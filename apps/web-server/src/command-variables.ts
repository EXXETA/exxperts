import os from "node:os";
import path from "node:path";

/**
 * What a command's variables stand for, so that "$HOME/Taxes.pdf" is known to be the same place as "~/Taxes.pdf". Each
 * `$NAME`, `${NAME}`, `$(…)`, `%NAME%`, `$env:NAME` and `{a,b}` becomes one sign in the command's text, which then
 * stands in its words like any letter, and `filled` gives a word with the values in the signs' place. Nothing is run:
 * what a program would answer is known only for the few that say where something is.
 */

const FIRST_SIGN = 0xe000, MOST_SIGNS = 1_000;
/** Stands for the folder the command is in at that point. */
export const HERE = "\uf8ff";
const SIGN = /[\ue000-\uf0ff]/, SIGNS = /[\ue000-\uf0ff]/g;
const MOST_READINGS = 24;
const DEEPEST = 8;

/** How a sign is known: by its values, not at all (`unclear`), or not itself but what it comes from is among the command's other words. */
interface Known { values: string[]; unclear: boolean }
const FROM_WORDS: Known = { values: [], unclear: false };
const UNCLEAR: Known = { values: [], unclear: true };
const known = (...values: string[]): Known => ({ values, unclear: false });

/** Programs that answer with names they were given or found beside them, with a date, or with a folder made for the moment. */
const NAMES_ONLY = /^(?:ls|find|fd|cat|head|tail|sort|uniq|cut|tr|sed|awk|gawk|grep|egrep|fgrep|rg|wc|echo|printf|basename|dirname|realpath|readlink|cygpath|date|mktemp|seq|shuf|rev|tac|xargs|stat|file|du|test|true|get-childitem|gci|dir|get-item|gi|get-content|gc|get-date|where-object|where|sort-object|select-object|select|foreach-object|split-path|resolve-path|new-temporaryfile|get-random|measure-object)$/i;
/** Filled in by the shell from what the command itself gives, or never a place. */
const OF_THE_SHELL = /^(?:\d+|[@*?$!#_-]|PSItem|args|input|matches|null|true|false|RANDOM|SECONDS|LINENO|UID|EUID|PPID|HOSTNAME|OSTYPE|IFS|OPTARG|OPTIND|REPLY|LASTEXITCODE|BASH\w*|PIPESTATUS|FUNCNAME)$/i;

const bare = (word: string): string => word.replace(/["']/g, "").trim();
const WORD = String.raw`(?:"[^"]*"|'[^']*'|\\.|[^\s"'\`;|&<>(){},])+`;

export class CommandWords {
	private readonly signs: { raw: string; of: () => Known }[] = [];
	private readonly set = new Map<string, string[]>();
	private readonly more = new Map<string, string>();
	/** Being looked up: one that is made from itself has the value it had before. */
	private readonly asking = new Set<string>();
	readonly text: string;

	constructor(command: string, private readonly environment: NodeJS.ProcessEnv = process.env) {
		// "Join-Path $HOME Taxes.pdf" is written as the place it gives.
		this.text = this.signed(command.replace(new RegExp(String.raw`\bjoin-path\s+(?:-path\s+)?(${WORD})\s+(?:-childpath\s+)?(${WORD})`, "gi"), "$1/$2"));
		this.findSet(this.text);
	}

	private sign(raw: string, of: () => Known): string {
		if (this.signs.length >= MOST_SIGNS) return raw;
		this.signs.push({ raw, of });
		return String.fromCharCode(FIRST_SIGN + this.signs.length - 1);
	}

	private signed(text: string): string {
		let out = "";
		for (let at = 0; at < text.length;) {
			const rest = text.slice(at, at + 4_096), char = text[at]!;
			let match: RegExpExecArray | null;
			if (char === "$" && rest.startsWith("$((")) {
				const end = text.indexOf("))", at);
				if (end > 0) { out += this.sign(text.slice(at, end + 2), () => FROM_WORDS); at = end + 2; continue; }
			} else if (char === "$" && rest[1] === "(") {
				const end = closing(text, at + 1);
				if (end > 0) { out += this.answered(text.slice(at + 2, end), text.slice(at, end + 1)); at = end + 1; continue; }
			} else if (char === "`" && (match = /^`([^`\n]+)`/.exec(rest))) {
				out += this.answered(match[1]!, match[0]);
				at += match[0].length;
				continue;
			} else if (char === "$" && rest[1] === "{") {
				const end = closing(text, at + 1);
				if (end > 0) {
					const inside = this.signed(text.slice(at + 2, end));
					out += this.sign(text.slice(at, end + 1), () => this.shaped(inside));
					at = end + 1;
					continue;
				}
			} else if (char === "$" && (match = /^\$(?:(env):|(?:global|script|local|private):)?([A-Za-z_]\w*|[\d@*?$!#_-])/i.exec(rest))) {
				const [, env, name] = match;
				// What PowerShell says of a file it goes through: its name or its place.
				const whole = match[0] + (/^\.(?:FullName|Name|BaseName|DirectoryName|Directory|PSPath|ProviderPath|Path)\b/i.exec(rest.slice(match[0].length))?.[0] ?? "");
				out += this.sign(whole, () => (env ? this.environmentOf(name!, true) : this.valueOf(name!)));
				at += whole.length;
				continue;
			} else if (char === "%" && (match = /^%([A-Za-z_]\w+)%/.exec(rest))) {
				const name = match[1]!;
				out += this.sign(match[0], () => { const set = this.setTo(name, true); return set ?? this.environmentOf(name, true); });
				at += match[0].length;
				continue;
			} else if (char === "{" && (match = /^\{([^{}\s"']*,[^{}\s"']*)\}/.exec(rest))) {
				const each = match[1]!.split(",").map((one) => this.signed(one));
				out += this.sign(match[0], () => known(...each));
				at += match[0].length;
				continue;
			}
			out += char;
			at += 1;
		}
		return out;
	}

	/** Commands whose answer stands in the text, to be looked at as commands of their own. */
	readonly inner: string[] = [];

	private answered(command: string, raw: string): string {
		const inside = this.signed(command);
		this.inner.push(inside);
		return this.sign(raw, () => this.answerOf(inside));
	}

	private answerOf(command: string): Known {
		const last = command.trim();
		if (/^(?:pwd(?:\s+-[LP])?|get-location|gl)$/i.test(last)) return known(HERE);
		if (/^(?:whoami|id\s+-un|logname)$/i.test(last)) return known(userName());
		const [, program, word] = new RegExp(String.raw`^(cd|dirname|basename|realpath|readlink|echo|split-path|resolve-path|cygpath)\s+(?:-[-\w]+\s+)*(${WORD})\s*(?:(?:&&|;)\s*pwd(?:\s+-[LP])?)?$`, "i").exec(last) ?? [];
		if (program && word && (/\bpwd\b/.test(last) || !/^cd$/i.test(program))) {
			const { values } = this.known(bare(word));
			if (values.length > 0) {
				const from = values.map((value) => (value === "." ? HERE : value));
				return known(...from.map((value) => (/^(?:dirname|split-path)$/i.test(program) ? `${value}/..` : /^basename$/i.test(program) ? value.split(/[\\/]/).filter(Boolean).at(-1) ?? value : value)));
			}
		}
		const programs = command.split(/\|\||&&|[;|\n]/).map((part) => /^\s*(?:command\s+)?(\S+)/.exec(part)?.[1]).filter((each) => each !== undefined);
		return programs.length > 0 && programs.every((each) => NAMES_ONLY.test(each)) ? FROM_WORDS : UNCLEAR;
	}

	private findSet(text: string): void {
		const put = (name: string, value: string): void => { this.set.set(name, [...(this.set.get(name) ?? []), value]); };
		for (const [, name, plus, value] of text.matchAll(new RegExp(String.raw`(?:^|[\s;&|({"'])([A-Za-z_]\w*)(\+?)=(\(?${WORD}|(?=[\s;&|]|$))`, "g"))) {
			if (plus) this.more.set(name!, (this.more.get(name!) ?? "") + bare(value!));
			else if (value!.startsWith("(")) this.set.set(name!, []);
			else put(name!, bare(value!));
		}
		for (const [, name, value] of text.matchAll(/\bset\s+"?([A-Za-z_]\w*)=([^"&|\n]*)/gi)) put(name!, value!.trim());
		for (const [, name, list] of text.matchAll(/\bfor\s+([A-Za-z_]\w*)\s+in\s+([^;\n]*?)(?=;|\n|\sdo\s|$)/g)) {
			const each = [...list!.matchAll(new RegExp(WORD, "g"))].map(([word]) => bare(word));
			if (each.length > 0) for (const word of each) put(name!, word);
			else this.set.set(name!, []);
		}
		for (const [, words] of text.matchAll(/\b(?:read|mapfile|readarray)\s+([^;|&\n<]*)/g)) for (const name of words!.split(/\s+/)) if (/^[A-Za-z_]\w*$/.test(name) && !this.set.has(name)) this.set.set(name, []);
		// PowerShell sets a variable by its own name, which is a sign by now.
		for (const [, sign, plus, value] of text.matchAll(/([\ue000-\uf0ff])\s*(\+?)=(?!=)\s*([^;\n]*)/g)) {
			const name = nameIn(this.signs[sign!.charCodeAt(0) - FIRST_SIGN]?.raw);
			if (!name) continue;
			const word = new RegExp(`^${WORD}(?=\\s*[)}]?\\s*$)`).exec(value!.replace(/^[\s(]+/, "")), one = word && bare(word[0]);
			if (plus) this.more.set(name, (this.more.get(name) ?? "") + (one ?? ""));
			else if (one) put(name, one);
			else if (/^\s*[@(]*\s*["']/.test(value!) || NAMES_ONLY.test(/^[\s(@]*(\S+)/.exec(value!)?.[1] ?? "")) this.set.set(name, this.set.get(name) ?? []);
			else put(name, this.sign(value!, () => UNCLEAR));
		}
		for (const [, sign] of text.matchAll(/\bforeach\s*\(\s*([\ue000-\uf0ff])\s+in\b/gi)) {
			const name = nameIn(this.signs[sign!.charCodeAt(0) - FIRST_SIGN]?.raw);
			if (name && !this.set.has(name)) this.set.set(name, []);
		}
	}

	/** `loosely`: in a shell to which capitals are the same. */
	private setTo(name: string, loosely = false): Known | undefined {
		const key = this.set.has(name) ? name : loosely ? [...this.set.keys()].find((each) => each.toLowerCase() === name.toLowerCase()) : undefined;
		if (key === undefined || this.asking.has(key) || this.asking.size > DEEPEST) return undefined;
		this.asking.add(key);
		try {
			const all = this.set.get(key)!.map((value) => this.known(value));
			const values = [...new Set(all.flatMap((each) => each.values))].slice(0, MOST_READINGS), added = this.more.get(key);
			return { values: added ? [...values, ...values.flatMap((value) => this.known(added).values.map((end) => value + end))] : values, unclear: all.some((each) => each.unclear) };
		} finally {
			this.asking.delete(key);
		}
	}

	private environmentOf(name: string, loosely = false): Known {
		if (/^(?:HOME|USERPROFILE)$/i.test(name)) return known(os.homedir());
		if (/^(?:PWD|CD|OLDPWD)$/.test(name)) return known(HERE);
		if (/^(?:USER|USERNAME|LOGNAME)$/i.test(name)) return known(userName());
		const key = this.environment[name] !== undefined ? name : loosely ? Object.keys(this.environment).find((each) => each.toLowerCase() === name.toLowerCase()) : undefined;
		return key === undefined ? UNCLEAR : known(this.environment[key]!);
	}

	private valueOf(name: string): Known {
		const set = this.setTo(name) ?? this.setTo(name, true);
		if (set) return set;
		return OF_THE_SHELL.test(name) ? FROM_WORDS : this.environmentOf(name);
	}

	/** `${NAME}` with what may stand behind the name. */
	private shaped(inside: string): Known {
		const [, env, name, rest = ""] = /^(env:)?([A-Za-z_]\w*|\d+|[@*?$!#-])([^]*)$/i.exec(inside) ?? [];
		if (name === undefined) return inside.startsWith("#") ? FROM_WORDS : UNCLEAR;
		const own = env ? this.environmentOf(name, true) : this.valueOf(name);
		if (rest === "" || rest.startsWith("[")) return own;
		const other = /^:?[-=+?]([^]*)$/.exec(rest);
		if (other && !/^:?\?/.test(rest)) {
			const instead = this.known(bare(other[1]!));
			return { values: [...own.values, ...instead.values], unclear: own.unclear && own.values.length > 0 || instead.unclear };
		}
		if (other) return own;
		// A part of the value: its name alone, or another file beside it.
		if (/^##?\*\/$/.test(rest)) return { ...own, values: own.values.map((value) => value.split("/").at(-1)!) };
		if (/^%%?\/\*$/.test(rest)) return { ...own, values: own.values.map((value) => `${value}/..`) };
		return { ...own, values: own.values.map((value) => (value.includes("/") ? `${value.slice(0, value.lastIndexOf("/"))}/*` : "*")) };
	}

	private known(word: string): Known {
		let values = [""], unclear = false;
		for (const part of word.split(/([\ue000-\uf0ff])/)) {
			if (part === "") continue;
			const sign = SIGN.test(part) ? this.signs[part.charCodeAt(0) - FIRST_SIGN] : undefined;
			const of = sign ? sign.of() : known(part);
			unclear ||= of.unclear;
			values = values.flatMap((value) => of.values.map((each) => value + each)).slice(0, MOST_READINGS);
		}
		return { values, unclear };
	}

	/** A word with what its signs stand for; as it was written where one of them isn't known. `guess`: with `*` for that one. */
	filled(word: string, guess = false): string[] {
		if (!SIGN.test(word)) return [word];
		const { values } = this.known(guess ? word.replace(SIGNS, (sign) => (this.signs[sign.charCodeAt(0) - FIRST_SIGN]?.of().values.length ? sign : "*")) : word);
		return [...new Set([...values, this.written(word)])];
	}

	/** As the command has it. */
	written(word: string): string {
		let out = word;
		for (let depth = 0; depth < DEEPEST && SIGN.test(out); depth += 1) out = out.replace(SIGNS, (sign) => this.signs[sign.charCodeAt(0) - FIRST_SIGN]?.raw ?? "");
		return out;
	}

	/** Whether the place this word begins at can't be known from the command. */
	unclear(word: string): boolean {
		const first = /^["(@]*([\ue000-\uf0ff])/.exec(word)?.[1];
		return first !== undefined && !!this.signs[first.charCodeAt(0) - FIRST_SIGN]?.of().unclear;
	}
}

const nameIn = (raw: string | undefined): string | undefined => /^\$\{?(?:(?:global|script|local|private):)?([A-Za-z_]\w*)\}?$/i.exec(raw ?? "")?.[1];

function userName(): string {
	try {
		return os.userInfo().username;
	} catch {
		return path.basename(os.homedir());
	}
}

/** Where the bracket that opens at `from` closes; -1 where it doesn't. What stands in quotes closes nothing. */
function closing(text: string, from: number): number {
	const open = text[from]!, close = open === "(" ? ")" : "}";
	let depth = 0, quote = "";
	for (let at = from; at < text.length && at < from + 4_096; at += 1) {
		const char = text[at]!;
		if (char === "\\") at += 1;
		else if (quote) { if (char === quote) quote = ""; } else if (char === "'" || char === "\"") quote = char;
		else if (char === open) depth += 1;
		else if (char === close && --depth === 0) return at;
	}
	return -1;
}
