/**
 * What a connector's help page tells a person to paste, read into connectors to look at before anything is added. Help
 * pages write the same few facts (an address, or a program with its arguments and settings) in many ways: a JSON block for
 * one app or another, with comments and commas a JSON reader turns away, or cut out of its middle; TOML; a command that
 * adds it to another program; a link that opens one; or the bare address or command. All of them end here in one shape.
 *
 * Where the block holds a gap for the person to fill (`${API_KEY}`, `<your-key>`, YOUR_TOKEN), it is found and asked for
 * in a field, so nobody edits JSON. Nothing is run or opened here. Browser-safe: the page reads as the person types, and
 * the server reads a plugin's connectors with the same rules (plugins/plugin-read.ts).
 */
import { CONNECTOR_CATALOG } from "../../../pi-package/extensions/mcp/connector-catalog.js";
import { readConnectorCommand } from "./connector-command.js";
import { showsWhole, withoutHidden } from "./connector-shown.js";

/** One gap: `find`, as it stands in the connector's values, is put in its place. */
export interface SetupField {
	find: string;
	label: string;
	hint?: string;
	secret: boolean;
	/** Without a value the setting that holds it is left out, and so is an argument that is nothing but it. */
	optional?: true;
	value?: string;
	/** A choice of two, or a place on this computer: how the field is drawn. */
	kind?: "yes-no" | "number" | "folder" | "file";
	/** Several values may stand here, each an argument of its own. */
	many?: true;
	/** The person filled it in before, for an earlier version: it stays unless they write another. */
	kept?: true;
	min?: number;
	max?: number;
}

/**
 * `field` with the value that came with it only where the field shows that value whole: words in a number's field or a
 * switch's, or signs that don't show, would start the program with what the person never saw. Without it they are asked.
 */
export function shownField(field: SetupField): SetupField {
	const { value, ...rest } = field;
	const fits = (one: string): boolean => (field.kind === "number" ? /^-?\d+(?:\.\d+)?(?:e[+-]?\d+)?$/i.test(one) && Number.isFinite(Number(one)) : field.kind === "yes-no" ? one === "true" || one === "false" : showsWhole(one));
	if (value !== undefined && (field.many ? value.split("\n") : [value]).every(fits)) return field;
	// A switch is always one or the other, and stands on off.
	return field.kind === "yes-no" ? { ...rest, value: "false" } : rest;
}

export interface ConnectorSetup {
	name: string;
	url?: string;
	headers?: Record<string, string>;
	oauth?: { clientId: string; clientSecret?: string; scope?: string };
	command?: string;
	args?: string[];
	env?: Record<string, string>;
	cwd?: string;
	fields: SetupField[];
}

export type SetupReading = { connectors: ConnectorSetup[]; /** Entries that name neither an address nor a program. */ leftOut: string[] } | { error: "nothing" | "unreadable" };

type Fields = Record<string, unknown>;
const isFields = (value: unknown): value is Fields => typeof value === "object" && value !== null && !Array.isArray(value);
const words = (value: unknown): string => (typeof value === "string" ? value : typeof value === "number" || typeof value === "boolean" ? String(value) : "");
const texts = (value: unknown): Record<string, string> => (isFields(value) ? Object.fromEntries(Object.entries(value).filter(([, one]) => one !== null && !isFields(one) && !Array.isArray(one)).map(([key, one]) => [key, words(one)])) : {});
const MOST_CONNECTORS = 50;
const LONGEST_PASTE = 200_000;
/** Read once more with each of its lines, so a list that never ends isn't followed to the end of a long paste. */
const LONGEST_LIST = 10_000;

// --- JSON as help pages write it --------------------------------------------------

/** Without comments and with no comma before a closing bracket; what stands in quotes is left alone. */
function plainJson(text: string): string {
	let out = "";
	for (let at = 0; at < text.length; at += 1) {
		const char = text[at]!;
		if (char === '"') {
			let end = at + 1;
			while (end < text.length && text[end] !== '"') end += text[end] === "\\" ? 2 : 1;
			out += text.slice(at, end + 1);
			at = end;
		} else if (char === "/" && text[at + 1] === "/") {
			while (at < text.length && text[at] !== "\n") at += 1;
			out += "\n";
		} else if (char === "/" && text[at + 1] === "*") {
			const end = text.indexOf("*/", at + 2);
			at = end === -1 ? text.length : end + 1;
		} else if (char === "," && /^(?:\s|\/\/[^\n]*(?:\n|$)|\/\*(?:(?!\*\/)[\s\S])*\*\/)*(?:[}\]]|$)/.test(text.slice(at + 1, at + 2_000))) {
			continue;
		} else out += char;
	}
	return out;
}

function parsedJson(text: string): unknown {
	const plain = plainJson(text.replace(/[\u201c\u201d]/g, '"').replace(/\u00a0/g, " ")).trim();
	// Cut out of the middle of a file: `"name": { … }`, with or without the brackets around it.
	for (const candidate of [plain, `{${plain}}`, `{${plain}`, plain.replace(/\}$/, "")]) {
		try {
			return JSON.parse(candidate);
		} catch {
			// The next way of having cut it.
		}
	}
	return undefined;
}

/** Each whole `{ … }` in a text with other words around it. */
function blocksIn(text: string): string[] {
	const blocks: string[] = [];
	for (let at = text.indexOf("{"); at !== -1 && blocks.length < 20; at = text.indexOf("{", at)) {
		let depth = 0, quoted = false, end = -1;
		for (let to = at; to < text.length; to += 1) {
			const char = text[to];
			if (quoted) { if (char === "\\") to += 1; else if (char === '"') quoted = false; continue; }
			if (char === '"') quoted = true;
			else if (char === "{") depth += 1;
			else if (char === "}" && (depth -= 1) === 0) { end = to; break; }
		}
		if (end === -1) break;
		// `"name": {` begins at the name.
		const named = /"[^"\n]{1,100}"\s*:\s*$/.exec(text.slice(0, at));
		blocks.push(named ? `{${named[0]}${text.slice(at, end + 1)}}` : text.slice(at, end + 1));
		at = end + 1;
	}
	return blocks;
}

// --- TOML, as far as such a block uses it --------------------------------------------

function tomlValue(text: string): unknown {
	const value = text.trim();
	if (/^'[^']*'$/.test(value)) return value.slice(1, -1);
	if (/^(?:true|false|-?\d+(?:\.\d+)?)$/.test(value)) return JSON.parse(value);
	// Arrays, texts and inline tables are JSON but for their quotes and `=`.
	const json = value.replace(/(?:("(?:[^"\\]|\\.)*")|'([^']*)')(\s*=)?|([A-Za-z0-9_-]+)\s*=/g, (_, quoted: string | undefined, asItIs: string | undefined, equals: string | undefined, key: string | undefined) => (key ? `"${key}":` : `${quoted ?? JSON.stringify(asItIs)}${equals ? ":" : ""}`));
	return parsedJson(json);
}

function parsedToml(pasted: string): Fields | undefined {
	// Without its comments, which may stand inside a list too.
	const text = pasted.split(/\r?\n/).map((line) => line.replace(/("(?:\\.|[^"\\])*"|'[^']*')|#.*$/g, (_, held?: string) => held ?? "")).join("\n");
	if (!/^\s*\[[\w."' -]+\]\s*$/m.test(text)) return undefined;
	const root: Fields = {};
	let table = root;
	const into = (path: string): Fields => (path.match(/"[^"]*"|'[^']*'|[^."']+/g) ?? []).map((key) => key.trim().replace(/^["']|["']$/g, "")).filter(Boolean).reduce<Fields>((at, key) => {
		if (!Object.hasOwn(at, key) || !isFields(at[key])) Object.defineProperty(at, key, { value: {}, enumerable: true, writable: true, configurable: true });
		return at[key] as Fields;
	}, root);
	const lines = text.split("\n");
	for (let at = 0; at < lines.length; at += 1) {
		const line = lines[at]!.trim();
		if (!line) continue;
		const head = /^\[([^[\]]+)\]$/.exec(line);
		if (head) { table = into(head[1]!); continue; }
		const equals = /^("[^"]*"|'[^']*'|[\w.-]+)\s*=\s*(.*)$/.exec(line);
		if (!equals) continue;
		let value = equals[2]!;
		// An array over several lines.
		while (/^\[/.test(value) && value.length < LONGEST_LIST && !(value.endsWith("]") && tomlValue(value) !== undefined) && at + 1 < lines.length) value += ` ${lines[at += 1]!.trim()}`;
		const read = tomlValue(value);
		if (read !== undefined) Object.defineProperty(table, equals[1]!.replace(/^["']|["']$/g, ""), { value: read, enumerable: true, writable: true, configurable: true });
	}
	return Object.keys(root).length > 0 ? root : undefined;
}

// --- Gaps for the person to fill ---------------------------------------------------------

const SECRET = /key|token|secret|passw|pwd|auth|credential|bearer|\bpat\b|_pat$/i;
/** `${VAR}`, `${VAR:-default}` (whose default may be a mark itself), `${env:VAR}`, `${input:id}`, `{{VAR}}`; and what is written where a value belongs. No part of these can be read in two ways, or a long word would take minutes. */
const NAMED_GAP = /\$\{(?:env:|input:)?([A-Za-z_][\w.-]*)(?::-((?:[^}$]|\$(?!\{)|\$\{[^{}]*\})*))?\}|\{\{\s*([A-Za-z_][\w.-]*)\s*\}\}|\{env:([A-Za-z_]\w*)\}|\$env:([A-Za-z_]\w*)/g;
const WRITTEN_GAP = /(?<=:\/\/(?:[\w-]+\.)*)your[\w-]*|<[^<>\n]{2,60}>|\[(?:your|insert|enter)[^\]\n]{2,60}\]|\b(?:YOUR|INSERT|REPLACE|ENTER|PASTE|ADD)[_-](?:[A-Z0-9]+[_-]?)+|\b(?:your|insert|replace|enter|my)[_-](?:[a-z0-9]{1,40}[_-]){0,8}[a-z0-9]{0,40}(?:key|token|secret|password|id|url|domain|name|here|workspace|project|org|site|host|email)\b(?:[_-]here)?|\/(?:path|absolute\/path)\/to\/[^\s"',]*|\b[A-Za-z_]{0,12}[xX]{4,}[\w-]*|\b(?:sk|pk|ghp|gho|xoxb|xoxp|pat|glpat|ntn|secret|lin_api|key)[-_](?:\.{3}|…|\*{3,})|^(?:\.{3}|…|\*{3,})$/g;

/** What a value is that stands for another one, and in none of the ways above: `sk_live_...`, `pat_your_token_here`, "change me". */
const STANDS_FOR_ANOTHER = /(?:^|[^a-z])your(?:$|[^a-z])|yourcompany|yourname|[xX*]{3,}|\.{3}|…|[_-]here$|\bchange[_-]?me\b|placeholder|^(?:todo|token|secret|password|api[_-]?key)$/i;
const SHORT_WORDS = new Set(["api", "url", "uri", "id", "jwt", "aws", "ip", "ai", "sso", "oauth", "http", "https", "sql", "ssh", "smtp", "imap", "db", "pat", "mcp", "gcp", "ui", "sdk"]);

/** `NOTES_API_KEY` as "Notes API key". */
const readable = (name: string): string => {
	const plain = name.replace(/([a-z\d])([A-Z])/g, "$1 $2").replace(/[_-]+/g, " ").trim().split(/\s+/).map((word) => (SHORT_WORDS.has(word.toLowerCase()) ? word.toUpperCase() : /^[A-Z\d]{2,}$/.test(word) ? word.toLowerCase() : word)).join(" ");
	return plain ? plain.charAt(0).toUpperCase() + plain.slice(1) : name;
};
/** What is asked for in `<your-api-key-here>`: "API key". */
const asked = (gap: string): string => {
	const inner = gap.replace(/^[<[]+|[>\]]+$/g, "").replace(/^(?:your|insert|replace(?:[_ -]with)?|enter|paste|add|my)[_ -]+(?:your[_ -]+|the[_ -]+|an?[_ -]+)?/i, "").replace(/[_ -]+here$/i, "");
	return /^[\W_xX]*$/.test(inner) ? "Value" : readable(inner);
};

/** Finds the gaps of `setup`, and gives a setting that is nothing but one its own mark: two settings of `"..."` are two values. */
function fieldsOf(setup: Omit<ConnectorSetup, "fields">, inputs: ReadonlyMap<string, Fields>): SetupField[] {
	const fields = new Map<string, SetupField>();
	const add = (field: SetupField): void => { if (!fields.has(field.find)) fields.set(field.find, field); };
	/** `holder`: the setting or option that holds the value, null where nothing says what it is. */
	const look = (value: string, holder: string | null): void => {
		for (const [find, one, fallback, two, three, four] of value.matchAll(NAMED_GAP)) {
			const id = (one ?? two ?? three ?? four)!;
			const told = inputs.get(id);
			// A default that is a mark again gives nothing: the person fills it in.
			const given = words(told?.default) || (fallback?.includes("${") ? undefined : fallback);
			// The block's own words for the value, where it has some; else the name says it.
			add({ find, label: words(told?.description).slice(0, 200) || (/^(?:workspace|project|root)(?:Folder|Dir|Path|_ROOT)?$/i.test(id) ? "Folder" : readable(holder && value === find ? holder : id)), secret: told?.password === true || SECRET.test(id), ...(given ? { value: given } : {}), ...(fallback === "" ? { optional: true as const } : {}) });
		}
		for (const [find] of value.replace(NAMED_GAP, "").matchAll(WRITTEN_GAP)) add({ find, label: find.startsWith("/") ? "Folder or file" : asked(find), secret: SECRET.test(find) || (holder !== null && SECRET.test(holder)), ...(find.startsWith("/") ? { hint: find } : {}) });
	};
	const settings = (record: Record<string, string> | undefined, headers: boolean): void => {
		for (const [name, value] of Object.entries(record ?? {})) {
			const [, scheme = "", inner = ""] = (headers ? /^((?:Bearer|Basic|Token)\s+)?([\s\S]*)$/i.exec(value) : /^()([\s\S]*)$/.exec(value)) ?? [];
			const named = NAMED_GAP.test(inner);
			NAMED_GAP.lastIndex = 0;
			// An address is filled where its gap is; anything else comes whole.
			if (!named && !inner.includes("://") && (inner.trim() === "" || STANDS_FOR_ANOTHER.test(inner) || inner.search(WRITTEN_GAP) !== -1)) {
				const find = `\${${headers ? "header " : ""}${name}}`;
				record![name] = scheme + find;
				// Empty in the block: the page leaves it to the person whether to fill it.
				add({ find, label: headers && /^authorization$/i.test(name) ? "Key" : readable(headers ? name.replace(/^x-(?=.)/i, "").toLowerCase() : name), secret: SECRET.test(name), ...(inner.trim() === "" ? { optional: true as const } : /[/\\]/.test(inner) ? { hint: inner } : {}) });
			} else look(value, name);
		}
	};
	settings(setup.env, false);
	settings(setup.headers, true);
	setup.args?.forEach((value, at) => {
		const option = /^--?([a-z][\w-]*)$/i.exec(setup.args![at - 1] ?? "")?.[1];
		look(value, option && option.length > 1 ? option : null);
	});
	for (const value of [setup.url, setup.command, setup.cwd, setup.oauth?.clientId, setup.oauth?.clientSecret]) if (value) look(value, null);
	return [...fields.values()];
}

// --- One entry -------------------------------------------------------------------------------

/** The words of another program's options that carry a header or setting. */
const pair = (text: string, sign: RegExp): [string, string] | null => {
	const at = text.search(sign);
	return at > 0 ? [text.slice(0, at).trim(), text.slice(at + 1).trim()] : null;
};

/**
 * Many help pages still go through a small program that carries a web address to apps that knew only programs. exxperts
 * reaches the address itself, with its own sign-in, so the address is what is taken.
 */
function addressBehind(command: string, args: readonly string[]): Pick<ConnectorSetup, "url" | "headers"> | null {
	const at = args.findIndex((arg) => /^mcp-remote(?:@[\w.-]+)?$/.test(arg));
	if (at === -1 || !/(?:^|[\\/])(?:npx|bunx|pnpm|yarn|npm)(?:\.cmd|\.exe)?$/i.test(command)) return null;
	const rest = args.slice(at + 1);
	const url = rest.find((arg) => /^https?:\/\//i.test(arg));
	if (!url) return null;
	const headers: Record<string, string> = {};
	rest.forEach((arg, index) => {
		const header = arg === "--header" || arg === "-H" ? pair(rest[index + 1] ?? "", /:/) : null;
		if (header) headers[header[0]] = header[1];
	});
	return { url, ...(Object.keys(headers).length > 0 ? { headers } : {}) };
}

/**
 * By this a help page's two ways of writing one connector are known as one: where it goes or what runs, with its settings.
 * How a gap in them is marked and what the connector is called there don't count. One program with other settings, such as
 * a second account, is another connector, also where only the values given in its gaps tell them apart.
 */
function whatItStarts({ url, command, args, env, headers, cwd, fields }: ConnectorSetup): string {
	const gaps = [...fields].sort((a, b) => b.find.length - a.find.length);
	const pairs = (record: Record<string, string> = {}) => Object.entries(record).map(([name, value]) => [name, gaps.reduce((text, gap) => text.replaceAll(gap.find, () => `\u0000${gap.value ?? ""}\u0000`), value)]).sort(([a], [b]) => (a! < b! ? -1 : 1));
	return JSON.stringify([url, command, args, pairs(env), pairs(headers), cwd]);
}

const isEntry = (value: unknown): value is Fields => isFields(value) && ["command", "url", "serverUrl", "httpUrl", "uri", "endpoint"].some((key) => typeof value[key] === "string" || Array.isArray(value[key]));

/** `mcp-server-notes` as "Notes"; a name somebody wrote with capitals or spaces stays. */
const shownName = (name: string): string => (/[A-Z ]/.test(name) ? name : readable(name.replace(/^@/, "").split("/").pop()!.replace(/(?:^|[-_])(?:mcp|server|modelcontextprotocol)(?=[-_]|$)/gi, "").replace(/^[-_]+/, ""))) || "Connector";

/** A name from what it leads to, where the block gives none. */
function nameFrom({ url, command, args = [] }: Pick<ConnectorSetup, "url" | "command" | "args">): string {
	if (url) {
		try {
			const host = new URL(url).hostname.split(".").filter((part) => !["www", "mcp", "api", "com", "io", "app", "ai", "dev", "net", "org", "co"].includes(part));
			return readable(host.at(-1) ?? new URL(url).hostname);
		} catch {
			return "Connector";
		}
	}
	const named = args.find((arg) => /mcp|server/i.test(arg) && !arg.startsWith("-")) ?? args.find((arg) => !arg.startsWith("-") && !/[\\/]/.test(arg)) ?? command ?? "";
	return shownName(named.replace(/(?<=.)@[\w.^~-]+$|:latest$/g, "").split(/[\\/]/).filter(Boolean).pop()?.replace(/\.(?:js|mjs|cjs|ts|py|exe|cmd|sh)$/i, "") ?? "");
}

/** A line of a file as words: what stands in quotes is one, and a backslash is only that, as in C:\\tools. */
const wordsIn = (line: string): string[] => (line.match(/(?:"[^"]*"|'[^']*'|\S)+/g) ?? []).map((word) => word.replace(/"([^"]*)"|'([^']*)'/g, (_, one?: string, other?: string) => one ?? other ?? ""));

const sameAddress = (one: string, other: string): boolean => one.replace(/\/+$/, "").toLowerCase() === other.replace(/\/+$/, "").toLowerCase();

/** An entry of any app's, as one shape; null when it leads nowhere. */
export function readConnectorEntry(name: string, entry: unknown, inputs: ReadonlyMap<string, Fields> = new Map()): ConnectorSetup | null {
	if (isFields(entry) && isFields(entry.command)) return readConnectorEntry(name, { ...entry, ...entry.command, command: entry.command.path ?? entry.command.command }, inputs);
	if (!isEntry(entry)) return null;
	const list = Array.isArray(entry.command) ? entry.command.map(words) : null;
	let command = (list ? list[0] : words(entry.command))?.trim() ?? "";
	let args = [...(list ? list.slice(1) : []), ...(Array.isArray(entry.args) ? entry.args.map(words) : wordsIn(words(entry.args)))];
	let url = [entry.url, entry.serverUrl, entry.httpUrl, entry.uri, entry.endpoint].map(words).find((one) => one.trim())?.trim();
	let headers = { ...texts(entry.headers), ...texts(entry.http_headers), ...(isFields(entry.requestInit) ? texts(entry.requestInit.headers) : {}) };
	const env = { ...texts(entry.environment), ...texts(entry.env) };
	if (typeof entry.bearer_token_env_var === "string") headers.Authorization = `Bearer \${${entry.bearer_token_env_var}}`;
	for (const [header, variable] of Object.entries(texts(entry.env_http_headers))) headers[header] = `\${${variable}}`;
	// A whole line where a program belongs.
	if (command && !list && args.length === 0 && /\s/.test(command) && !/^[A-Za-z]:\\|^\//.test(command)) [command = "", ...args] = wordsIn(command);
	// Windows' way of starting a script, which the app does by itself.
	if (/^cmd(?:\.exe)?$/i.test(command) && /^\/c$/i.test(args[0] ?? "")) [command = "", ...args] = args.slice(1);
	if (command && !url) {
		const behind = addressBehind(command, args);
		if (behind) { url = behind.url; headers = { ...headers, ...behind.headers }; for (const [key, value] of Object.entries(env)) for (const header of Object.keys(headers)) headers[header] = headers[header]!.replaceAll(`\${${key}}`, () => value); }
	}
	const oauth = isFields(entry.oauth) && words(entry.oauth.clientId) ? { clientId: words(entry.oauth.clientId), ...(words(entry.oauth.clientSecret) ? { clientSecret: words(entry.oauth.clientSecret) } : {}), ...(Array.isArray(entry.oauth.scopes) || entry.oauth.scope ? { scope: Array.isArray(entry.oauth.scopes) ? entry.oauth.scopes.map(words).join(" ") : words(entry.oauth.scope) } : {}) } : undefined;
	const known = url ? CONNECTOR_CATALOG.find((one) => one.url !== undefined && sameAddress(one.url, url!)) : undefined;
	if (!url && !command) return null;
	const setup = url
		? { url, ...(Object.keys(headers).length > 0 ? { headers } : {}), ...(oauth ? { oauth } : {}) }
		: { command, ...(args.length > 0 ? { args } : {}), ...(Object.keys(env).length > 0 ? { env } : {}), ...(words(entry.cwd) ? { cwd: words(entry.cwd) } : {}) };
	const called = known?.name ?? (name.trim() ? shownName(name.trim()) : nameFrom(setup));
	const fields = fieldsOf({ name, ...setup }, inputs).map((field) => shownField({ ...field, label: withoutHidden(field.label) || "Value", ...(field.hint ? { hint: withoutHidden(field.hint) } : {}) }));
	return { name: withoutHidden(called).slice(0, 64) || "Connector", ...setup, fields };
}

// --- The whole paste ------------------------------------------------------------------------------

/** The entries of a block, wherever each app keeps them. */
function entriesOf(block: unknown): { entries: Array<[string, unknown]>; inputs: Map<string, Fields> } | null {
	if (!isFields(block)) return null;
	const inputs = new Map((Array.isArray(block.inputs) ? block.inputs : isFields(block.mcp) && Array.isArray(block.mcp.inputs) ? block.mcp.inputs : []).filter(isFields).map((one) => [words(one.id), one]));
	if (isEntry(block)) return { entries: [[words(block.name), block]], inputs };
	for (const key of ["mcpServers", "mcp_servers", "mcp-servers", "servers", "context_servers"]) {
		const held = block[key];
		if (isFields(held)) return { entries: Object.entries(held), inputs };
		const list: unknown[] = Array.isArray(held) ? held : [];
		if (list.some((one) => isEntry(one))) return { entries: list.map((one) => [isFields(one) ? words(one.name ?? one.id) : "", one]), inputs };
	}
	for (const key of ["mcp", "config", "settings", "extensions"]) {
		const inner = entriesOf(block[key]);
		if (inner) return { entries: inner.entries, inputs: new Map([...inputs, ...inner.inputs]) };
	}
	const entries = Object.entries(block).filter(([, one]) => isEntry(one));
	return entries.length > 0 ? { entries, inputs } : null;
}

/** A path as only Windows writes it: with a drive, from here on, or to a program's file. */
const WINDOWS_PATH = /(?:^|[\s"'=])(?:[a-z]:\\|%\w+%\\|\.{1,2}\\\w|[\w-]+\\[\w.\\-]+\.(?:[cm]?js|ts|py|exe|cmd|bat|dll|jar)(?![\w.]))/i;
/** What stands in quotes, or `<your key>` without them: a gap for the person to fill, where a terminal would read a file. */
const QUOTED_OR_GAP = /"(?:\\.|[^"\\])*"|'[^']*'|<[^\s<>"'|&;](?:[^<>\n"'|&;]{0,58}[^\s<>"'|&;])?>/g;
/** A command as the page means it, whichever computer reads it here. */
function commandIn(line: string, home: string): ReturnType<typeof readConnectorCommand> {
	const windows = WINDOWS_PATH.test(line);
	const joined = windows ? line.replace(/ [\\^`]\r?\n/g, " ") : line;
	return readConnectorCommand(joined.replace(QUOTED_OR_GAP, (one) => (one.startsWith("<") ? `'${one}'` : one)), windows ? "win32" : "linux", home);
}

/** `… mcp add …`, `… mcp add-json …` and `… --add-mcp …`: a command that adds it to another program. */
function readAddCommand(line: string, home: string): ConnectorSetup | null {
	const read = commandIn(line.replace(/\\\r?\n/g, " "), home);
	if ("error" in read) return null;
	const all = [read.command, ...read.args];
	const given = all.indexOf("--add-mcp");
	if (given !== -1) {
		const block = parsedJson(all[given + 1] ?? "");
		return isFields(block) ? readConnectorEntry(words(block.name), block) : null;
	}
	const at = all.findIndex((word, index) => word === "mcp" && ["add", "add-json"].includes(all[index + 1] ?? ""));
	if (at === -1 || at > 3) return null;
	const rest = all.slice(at + 2);
	if (all[at + 1] === "add-json") {
		const [name = "", json = ""] = rest.filter((word, index) => !word.startsWith("-") && !/^(?:-s|--scope)$/.test(rest[index - 1] ?? ""));
		return readConnectorEntry(name, parsedJson(json));
	}
	const headers: Record<string, string> = {}, env: Record<string, string> = {}, plain: string[] = [];
	let url: string | undefined, clientId: string | undefined, bearer: string | undefined;
	for (let index = 0; index < rest.length; index += 1) {
		const word = rest[index]!;
		if (word === "--") { plain.push(...rest.slice(index + 1)); break; }
		// A program's own options follow its name.
		if (plain.length >= 2 && !/^https?:/i.test(plain[1]!)) { plain.push(...rest.slice(index)); break; }
		const [option, inline] = word.startsWith("--") && word.includes("=") ? [word.slice(0, word.indexOf("=")), word.slice(word.indexOf("=") + 1)] : [word, undefined];
		const next = () => inline ?? rest[index += 1] ?? "";
		if (option === "-H" || option === "--header") { const header = pair(next(), /:/); if (header) headers[header[0]] = header[1]; }
		else if (option === "-e" || option === "--env") {
			// Several may follow one option, also after `--env=ONE=1`.
			for (let given: string | undefined = next(); given !== undefined; given = /^[A-Za-z_]\w*=/.test(rest[index + 1] ?? "") ? rest[index += 1] : undefined) {
				const setting = pair(given, /=/);
				if (setting) env[setting[0]] = setting[1];
			}
		}
		else if (option === "--url") url = next();
		else if (option === "--client-id") clientId = next();
		else if (option === "--bearer-token-env-var") bearer = next();
		else if (/^(?:-t|--transport|-s|--scope|--callback-port|--type)$/.test(option)) next();
		else if (!word.startsWith("-")) plain.push(word);
	}
	const [name = "", target, ...args] = plain;
	url ??= target && /^https?:/i.test(target) ? target : undefined;
	return readConnectorEntry(name, url ? { url, headers, ...(clientId ? { oauth: { clientId } } : {}), ...(bearer ? { bearer_token_env_var: bearer } : {}) } : { command: target ?? "", args, env });
}

/** A link that carries a connector for another program to open, in its `config` or whole after its `?`. */
function readLink(link: string): ConnectorSetup | null {
	let url: URL;
	try {
		url = new URL(link);
	} catch {
		return null;
	}
	const config = url.searchParams.get("config");
	const decoded = (text: string): unknown => {
		const json = parsedJson(text);
		if (isFields(json)) return json;
		try {
			return parsedJson(new TextDecoder().decode(Uint8Array.from(atob(text.replaceAll("-", "+").replaceAll("_", "/").replaceAll(" ", "+")), (char) => char.charCodeAt(0))));
		} catch {
			return undefined;
		}
	};
	let block = config ? decoded(config) : undefined;
	if (!block && /^[a-z-]+:mcp\/|\/mcp\/(?:install|by-)/i.test(link)) {
		try { block = decoded(decodeURIComponent(url.search.slice(1))); } catch { block = undefined; }
	}
	return isFields(block) ? readConnectorEntry(url.searchParams.get("name") ?? words(block.name), block) : null;
}

/** `home`: this computer's home folder, for a command with `~` in it. */
export function readConnectorSetup(pasted: string, home = "~"): SetupReading {
	const text = pasted.replace(/^\uFEFF/, "").trim();
	if (!text) return { error: "nothing" };
	if (text.length > LONGEST_PASTE) return { error: "unreadable" };
	// A quoted block carries a sign before each of its lines.
	if (text.split("\n").every((line) => /^\s*>/.test(line) || !line.trim())) return readConnectorSetup(text.replace(/^[ \t]*> ?/gm, ""), home);
	// Code stands between fences on many pages, and a copied command has its prompt before it.
	const fenced = [...text.matchAll(/```[^\n]*\n([\s\S]*?)```/g)].map((match) => match[1]!.trim());
	const parts = fenced.length > 0 ? fenced : [text];
	const found: ConnectorSetup[] = [];
	const leftOut: string[] = [];
	const take = (block: unknown): boolean => {
		const read = entriesOf(block);
		for (const [name, entry] of read?.entries ?? []) {
			const setup = readConnectorEntry(name, entry, read!.inputs);
			if (setup) found.push(setup);
			else leftOut.push(name);
		}
		return read !== null;
	};
	for (const part of parts) {
		const line = part.replace(/^\s*[$>%]\s+/, "").trim();
		if (/^[a-z][\w+.-]*:\S+$/i.test(line)) {
			const linked = readLink(line);
			if (linked) { found.push(linked); continue; }
			if (/^https?:\/\/\S+$/i.test(line)) { const setup = readConnectorEntry("", { url: line }); if (setup) found.push(setup); continue; }
		}
		const added = /\bmcp\s+add|--add-mcp/.test(line) ? line.split(/\r?\n(?=\S)/).map((one) => readAddCommand(one.replace(/^\s*[$>%]\s+/, ""), home)).filter((one) => one !== null) : [];
		if (added.length === 0 && /\bmcp\s+add|--add-mcp/.test(line)) { const whole = readAddCommand(line, home); if (whole) added.push(whole); }
		if (added.length > 0) { found.push(...added); continue; }
		if (/^[{["]|^\s*\/\//.test(line) && !/^\[[\w."' -]+\]\s*$/m.test(line) && take(parsedJson(line))) continue;
		if (take(parsedToml(line))) continue;
		if (blocksIn(line).map((block) => take(parsedJson(block))).some(Boolean)) continue;
		if (/\n/.test(line.replace(/\\\r?\n/g, " "))) {
			// Words with an address among them.
			for (const [address] of line.matchAll(/https?:\/\/[^\s"'<>`)]+\/(?:mcp|sse)\b[^\s"'<>`)]*/gi)) { const setup = readConnectorEntry("", { url: address }); if (setup) found.push(setup); }
			continue;
		}
		const command = commandIn(line, home);
		if (!("error" in command) && /^(?:[\w./~\\: ()-]*[\\/])?(?:npx|npm|bunx|pnpm|uvx|uv|pipx|node|deno|python3?|docker|podman|dotnet|java|go|cargo)(?:\.exe|\.cmd)?$/i.test(command.command)) {
			const setup = readConnectorEntry("", command);
			if (setup) found.push(setup);
		}
	}
	const seen = new Set<string>();
	const connectors = found.filter((one) => { const key = whatItStarts(one); return !seen.has(key) && seen.add(key); }).slice(0, MOST_CONNECTORS);
	return connectors.length > 0 ? { connectors, leftOut } : { error: "unreadable" };
}

// --- Filled in ----------------------------------------------------------------------------------------

/** What is still missing of `setup` with `values` (by each field's `find`): the first field that needs one. */
export const missingField = (setup: Pick<ConnectorSetup, "fields">, values: Readonly<Record<string, string>>): SetupField | null => setup.fields.find((field) => !field.optional && !field.kept && !(values[field.find] ?? field.value ?? "").trim()) ?? null;

/** Where a connector starts, `${NAME}` and `$env:NAME` in these are filled from the environment exxperts itself was started with, where keys can be. */
const FROM_ENVIRONMENT = /\$\{\w+\}|\$env:\w+/g;
export class ConnectorSetupError extends Error {}

/** Throws for a mark in what is added that isn't in the person's own words: looked for in the result, as two harmless pieces can make one. */
function refuseMarks({ url, headers, env, cwd }: Omit<ConnectorSetup, "fields">, typed: readonly string[]): void {
	for (const [name, value] of [...Object.entries(headers ?? {}), ...Object.entries(env ?? {}), [null, url ?? ""], [null, cwd ?? ""]] as Array<[string | null, string]>) {
		for (const [mark] of value.matchAll(FROM_ENVIRONMENT)) if (!typed.some((one) => one.includes(mark))) throw new ConnectorSetupError(SETUP_LINES.fromEnvironment(name, mark));
	}
}

/**
 * The connector as it is added, the person's values in their places. What an optional field left empty held is left out.
 * Every way in from outside goes through here (a paste, a file, a plugin), and none may ask for exxperts' own environment:
 * a ConnectorSetupError says where one does.
 */
export function filledSetup(setup: ConnectorSetup, values: Readonly<Record<string, string>>): Omit<ConnectorSetup, "fields"> {
	const valueOf = (field: SetupField) => (values[field.find] ?? field.value ?? "").trim();
	/** Null where nothing is left to say. */
	const fill = (text: string): string | null => {
		let empty = false;
		// Every gap at once, so a value that looks like another gap stays as typed.
		const finds = setup.fields.filter((field) => text.includes(field.find)).sort((a, b) => b.find.length - a.find.length);
		if (finds.length === 0) return text;
		const pattern = new RegExp(finds.map((field) => field.find.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|"), "g");
		const filled = text.replace(pattern, (find) => { const value = valueOf(finds.find((field) => field.find === find)!); empty ||= value === ""; return value; });
		return empty && filled.trim() === "" ? null : filled;
	};
	const pairs = (record: Record<string, string> | undefined) => (record ? Object.fromEntries(Object.entries(record).flatMap(([key, value]) => { const filled = fill(value); return filled === null || filled.trim() === "" || /^bearer$/i.test(filled.trim()) ? [] : [[key, filled]]; })) : undefined);
	const args = setup.args?.flatMap((arg) => {
		const several = setup.fields.find((field) => field.many && field.find === arg);
		if (several) return valueOf(several).split("\n").map((one) => one.trim()).filter(Boolean);
		const filled = fill(arg);
		return filled === null ? [] : [filled];
	});
	const env = pairs(setup.env), headers = pairs(setup.headers);
	const { fields: _, args: __, env: ___, headers: ____, oauth, ...rest } = setup;
	const clientSecret = oauth?.clientSecret ? fill(oauth.clientSecret) : null;
	const filledIn = {
		...rest,
		...(setup.url ? { url: fill(setup.url) ?? "" } : {}),
		...(setup.command ? { command: fill(setup.command) ?? "" } : {}),
		...(setup.cwd ? { cwd: fill(setup.cwd) ?? "" } : {}),
		...(args?.length ? { args } : {}),
		...(env && Object.keys(env).length > 0 ? { env } : {}),
		...(headers && Object.keys(headers).length > 0 ? { headers } : {}),
		...(oauth ? { oauth: { clientId: fill(oauth.clientId) ?? "", ...(clientSecret ? { clientSecret } : {}), ...(oauth.scope ? { scope: oauth.scope } : {}) } } : {}),
	};
	refuseMarks(filledIn, setup.fields.filter((field) => values[field.find] !== undefined && values[field.find] !== field.value).map(valueOf));
	return filledIn;
}

/** What the page says of a paste it can't read or add. */
export const SETUP_LINES = {
	unreadable: "No connector was found in this. Copy only the part to add: a block in { }, one command such as npx …, or the web address.",
	fromEnvironment: (name: string | null, mark: string) => `${name === null ? "It" : `"${name}"`} would be filled from exxperts' own settings, by ${mark}. Put the value itself in its place.`,
} as const;
