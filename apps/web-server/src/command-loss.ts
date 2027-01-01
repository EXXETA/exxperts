import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { CommandWords, HERE } from "./command-variables.js";

/**
 * A file a cloud drive keeps only online has no blocks on this disk, and reading it would download it. A small file has
 * none either on Windows, which keeps it in the disk's own list: up to one block it counts as being here.
 */
export const onlyOnline = ({ blocks, size }: { blocks: number; size: number }): boolean => blocks === 0 && size > 512;

/**
 * What a command's own words say of the files it may take away or write over, in bash, PowerShell and cmd. It is a
 * guess and only ever steers what is kept ahead of the command (command-held-files.ts) and what is asked: a program
 * says nothing of what it does, so what these words miss is covered by what is held before every command.
 */

/** Words that take files away or give them another place, in the shells and in what programs call it. */
const TAKES_AWAY = /\b(?:rm|rmdir|mv|move|move-item|del|erase|rd|ri|mi|ren|rename|rename-item|remove|remove-item|removedirs|unlink|unlinksync|rmsync|rmtree|remove_tree|deletefile|delete|trash|shred|srm|rsync|robocopy|clean|gzip|gunzip|bzip2|bunzip2|xz|unxz|zstd|recycle\w*)\b|-delete\b|::delete\b|-delete:|--remove-(?:source-)?files\b|--delete\b|\/mir\b/i;
/** Of those, the words that only give another place: what they move is lost to nobody but what stood at its end. */
const MOVES = /\b(?:mv|move|move-item|mi|ren|rename|rename-item)\b/gi;
/** What git writes over or takes out of the working folder; its own folder it looks after itself. */
const GIT_TAKES = /\bgit\s+(?:-\S+\s+(?:[^\s-]\S*\s+)?)*(?:checkout|reset|restore|stash|switch|merge|rebase|pull|cherry-pick|revert|am|apply)\b/i;
/** Packers that leave a file alone while it has a second name. What they take away is in what they made of it. */
const PACKS = /\b(?:gzip|gunzip|pigz|unpigz|bzip2|bunzip2|xz|unxz|lzma|unlzma|lzip|compress|uncompress)\b/i;
/** Programs whose arguments are what they take away. */
const DELETES = /^(?:rm|rmdir|unlink|shred|srm|trash|del|erase|rd|ri|remove-item)$/i;
/** What may stand before the program a part of the command starts. */
const LEADS = /^(?:sudo|doas|command|builtin|exec|time|nohup|nice|ionice|env|xargs|do|then|else|elif|if|while|until|!|begin|process|foreach-object|foreach|%|call|&|\w+=.*)$/i;
/** A program that puts together a place in the home from its parts, in a language of its own: each part it names is looked for there too. */
const FROM_HOME = /\b(?:expanduser|path\.home|homedir|userprofile|environ|getenv|process\.env|dir\.home|getfolderpath|gethomedir)\b|\bENV\s*[[{]/i;
/** Programs that write into the file they are given. */
const IN_PLACE = /^(?:mogrify|truncate|shred|srm|exiftool|jpegoptim|optipng|dos2unix|unix2dos|tee|set-content|add-content|clear-content|out-file|sc|clc|ac)$/i;
const COPIES = /^(?:cp|copy|xcopy|copy-item|cpi|install|ditto|rsync|robocopy)$/i;
/** A program written into the command, or a script beside it, that writes into files: those it names count. */
const WRITES = /\bopen\([^)]*,\s*(?:mode\s*=\s*)?["'][^"']*[wax+]|\b(?:write(?:file(?:sync)?|_text|_bytes|alltext|allbytes|alllines)?|truncate|ftruncate|createwritestream|openwrite|savez?|save_as|saveas|to_csv|to_excel|to_json|dump|imwrite)\s*\(/i;
const GOES_THROUGH = /\b(?:i?glob|rglob|globsync|listdir|iterdir|scandir|walk|readdir(?:sync)?)\b/i;
/** A program that goes through a folder and writes: the files of the kinds it names may all be written over. */
function kindsWritten(program: string, folder: string): Place[] {
	if (!WRITES.test(program) || !GOES_THROUGH.test(program)) return [];
	const kinds = new Set([...program.matchAll(/(?<=["'*|(,])\*?\.([a-z0-9]{2,5})(?=["'|),])/gi)].map(([, kind]) => kind!.toLowerCase()));
	return [...kinds].slice(0, 20).map((kind) => ({ at: folder, like: `*.{${kind},${kind.toUpperCase()}}`, deep: true }));
}
/** What works on files its arguments don't name. */
const REACHES_FURTHER = /\$|`|%\w+%|\b(?:find|fd|xargs|parallel|git|make|npm|npx|pnpm|yarn|python[\d.]*|node|deno|bun|perl|ruby|php|java|osascript|awk|eval|source|sh|bash|zsh|dash|pwsh|powershell|cmd|cscript|wscript|get-childitem|gci|dir|for|foreach|forfiles)\b/i;

/** Programs that only read, whatever they are given: the few a room calls most. Everything else is taken to write. */
const READS = new Set(["ls", "cat", "head", "tail", "wc", "grep", "egrep", "fgrep", "pwd", "echo", "printf", "du", "df", "stat", "file", "date", "which", "cut", "tr", "diff", "cmp", "true", "cd", "basename", "dirname", "realpath", "whoami", "uname", "get-childitem", "get-content", "get-item", "get-location", "select-string", "test-path", "measure-object", "dir", "type"]);
export function onlyReads(command: string): boolean {
	if (/[><`$(){}\n]|\bexec\b/.test(command.replace(/\s2>\s?(?:&1|\/dev\/null)/g, " "))) return false;
	return command.split(/\|\||&&|[;|&]/).every((part) => {
		const first = /^\s*(\S+)/.exec(part)?.[1];
		return first === undefined || READS.has(first.toLowerCase());
	});
}

/** A word of the command that is a place: `at` is it, or the folder of a pattern, which `like` matches the names in; `deep`: at any depth. */
export interface Place { at: string; like?: string; deep?: true }
export interface Reach {
	takes: boolean;
	/** So much that hidden folders and what builds leave may go as well. */
	hidden: boolean;
	/** A second name would keep it from working. */
	packs: boolean;
	/** It may touch files its words don't name. */
	further: boolean;
	named: Place[];
	/** Files and folders it writes into. */
	over: Place[];
	/** What a move puts another file in the place of. */
	onto: Place[];
	/** It only moves. */
	moves: boolean;
	/** What a program that deletes is given, or one that writes with a part of its place not known: a folder above the room's counts too. */
	aims: Place[];
	/** Words that say what is deleted or written over, and nothing in the command says where that is. */
	unclear: string[];
}

/** Scripts beside the command whose own words count too, and how much of one is read. */
const SCRIPTS = new Set([".py", ".sh", ".bash", ".zsh", ".js", ".mjs", ".cjs", ".ts", ".rb", ".pl", ".php", ".ps1", ".bat", ".cmd"]);
const SCRIPT_MAX_BYTES = 200_000;
const MOST_WORDS = 2_000;

const wordsIn = (part: string): string[] => [...part.matchAll(/((?:"[^"]*"|'[^']*'|\\.|[^\s"'`;|&<>(){},])+)/g)].slice(0, MOST_WORDS).map(([word]) => word);
/** A word as the shells may read it: without its quotes, and with a backslash as an escape or as Windows' separator. */
const readings = (word: string): string[] => {
	const bare = word.replace(/["']/g, "");
	return [...new Set([bare, bare.replace(/\\(.)/g, "$1"), ...(bare.includes("=") ? [bare.slice(bare.indexOf("=") + 1)] : [])])].filter((each) => each.length > 0 && each.length < 4_096);
};
/** `~` is the person's home, `~name` that of an account beside it, `~+` and `~-` where the command is and was. */
const home = (word: string): string => word.replace(/^~([\w.+-]*)(?=$|[\\/])/, (_, name: string) => (name === "" ? os.homedir() : /^[+-]$/.test(name) ? HERE : name === path.basename(os.homedir()) ? os.homedir() : path.join(path.dirname(os.homedir()), name)));
/** Git Bash's way to write a drive: /c/Users for C:\Users. */
const drive = (word: string): string => (process.platform === "win32" ? word.replace(/^\/([a-z])\//i, "$1:/") : word);
const PATTERN = /[*?[]/;

/** `guess`: a part that isn't known stands for any name. */
function placesIn(word: string, bases: readonly string[], says: CommandWords, guess = false): Place[] {
	const found: Place[] = [];
	for (const filled of says.filled(word, guess)) for (const reading of readings(filled)) for (const base of bases) {
		const at = path.resolve(base, drive(home(reading).replaceAll(HERE, base)));
		if (PATTERN.test(reading)) {
			const parts = at.split(path.sep), first = parts.findIndex((part) => PATTERN.test(part)), folder = parts.slice(0, first).join(path.sep) || path.sep;
			if (fs.statSync(folder, { throwIfNoEntry: false })?.isDirectory()) found.push({ at: folder, ...(first === parts.length - 1 && !/^[*.]+$/.test(parts[first]!) ? { like: parts[first]! } : {}) });
		} else if (lstat(at)) found.push({ at });
	}
	return found.filter((place, at, all) => all.findIndex((other) => other.at === place.at && other.like === place.like) === at);
}

function lstat(at: string): fs.Stats | undefined {
	try {
		return fs.lstatSync(at, { throwIfNoEntry: false });
	} catch {
		return undefined;
	}
}

/** Quoted parts that are commands of their own, as after `sh -c` or `powershell -Command`. */
const inQuotes = (command: string): string[] => [...command.matchAll(/"((?:\\.|[^"\\\s])*\s(?:\\.|[^"\\])*)"|'([^'\s]*\s[^']*)'/g)].map(([, double, single]) => single ?? double!.replace(/\\(["\\$`])/g, "$1"));

/** The commands in a text. What stands in quotes belongs to one of them, and may as well be commands of its own. */
function partsOf(text: string): string[] {
	const parts = [""];
	let quote = "";
	for (let at = 0; at < text.length; at += 1) {
		const char = text[at]!;
		if (!quote && /[;|&\n]/.test(char)) { parts.push(""); continue; }
		if (char === quote) quote = "";
		else if (!quote && /["']/.test(char)) quote = char;
		parts[parts.length - 1] += char === "\\" && quote !== "'" && at + 1 < text.length ? char + text[++at]! : char;
	}
	return [...new Set([...(quote ? [] : parts), ...text.split(/[;|&\n]/)])].filter((part) => part.trim() !== "");
}

/** The arguments of the program that deletes in this part of a command, whatever starts it; null where none does. */
function deleted(part: string, words: readonly string[]): string[] | null {
	const programOf = (word: string): string => path.basename(word.replace(/["']/g, "")).replace(/\.exe$/i, "");
	const at = words.findIndex((word) => !LEADS.test(word) && !/^-/.test(word)), program = programOf(words[at] ?? "");
	if (/^find$/i.test(program) && /\s-delete\b|-exec(?:dir)?\s+(?:rm|unlink|shred|srm)\b/.test(part)) {
		const from = words.slice(at + 1), end = from.findIndex((word) => /^[-(!]/.test(word) && !/^-[HLPEXdsx]+$/.test(word));
		return from.slice(0, end < 0 ? undefined : end).filter((word) => !word.startsWith("-"));
	}
	if (/^rsync$/i.test(program) && /\s--delete/.test(part)) return words.slice(-1);
	return DELETES.test(program) ? words.slice(at + 1).filter((word) => !/^-/.test(word)) : null;
}

export function reachOf(command: string, cwd: string): Reach {
	const reach: Reach = { takes: TAKES_AWAY.test(command) || GIT_TAKES.test(command), hidden: TAKES_AWAY.test(command), packs: PACKS.test(command), further: REACHES_FURTHER.test(command), named: [], over: [], onto: [], moves: !TAKES_AWAY.test(command.replace(MOVES, " ")), aims: [], unclear: [] };
	const says = new CommandWords(command);
	reach.over.push(...kindsWritten(command, cwd));
	const bases = follow(says.text, cwd, says, reach);
	for (const inner of [...inQuotes(says.text), ...says.inner]) for (const base of bases) follow(inner, base, says, reach);
	if (FROM_HOME.test(command)) {
		const homes = ["", "Desktop", "Documents", "Downloads"].map((name) => path.join(os.homedir(), name));
		const there = [says.text, ...inQuotes(says.text)].flatMap(wordsIn).flatMap((word) => placesIn(word.replace(/^(["']?)[\\/]+/, "$1"), homes, says)).filter(({ at }) => !homes.includes(at));
		reach.named.push(...there);
		if (WRITES.test(command)) reach.over.push(...there);
	}
	return reach;
}

/** Adds what a command's text names to `reach`, and gives the folders it goes to. */
function follow(text: string, cwd: string, says: CommandWords, reach: Reach): string[] {
	const bases = [cwd];
	/** It went to a folder nobody can name: from there on, no place that begins there is known either. */
	let lost: string | undefined;
	const named = (word: string): Place[] => placesIn(word, bases, says);
	/** What is deleted or written over at a place that isn't known, or only in part. */
	const aim = (word: string, deletes: boolean): void => {
		if (says.unclear(word)) reach.unclear.push(says.written(word).replace(/["']/g, ""));
		else if (lost !== undefined && says.filled(word).some((each) => !/^["']*(?:[~\\/\uf8ff]|[a-z]:)/i.test(each))) reach.unclear.push(lost);
		const guessed = placesIn(word, bases, says, true);
		reach.aims.push(...(deletes ? guessed : guessed.filter(({ at, like }) => like !== undefined && namesLike(at, like))));
	};
	for (const part of partsOf(text)) {
		const words = wordsIn(part), at = words.findIndex((word) => !/^\w+=/.test(word) && !/^(?:sudo|command|time|nohup|env|do|then|else|if|while|until|!)$/i.test(word));
		const program = path.basename((words[at] ?? "").replace(/["']/g, "")).replace(/\.exe$/i, "");
		const args = words.slice(at + 1).filter((word) => !/^-{1,2}[\w-]+$/.test(word));
		if (/^(?:cd|pushd|set-location|sl|chdir)$/i.test(program)) {
			if (args[0] && says.unclear(args[0])) lost = says.written(args[0]).replace(/["']/g, "");
			// Without a word it goes home.
			for (const { at: folder } of named(args[0] ?? (/^cd$/i.test(program) ? "~" : "."))) if (!bases.includes(folder)) bases.unshift(folder);
			continue;
		}
		const places = words.flatMap(named);
		reach.named.push(...places);
		for (const word of deleted(part, words) ?? []) aim(word, true);
		for (const { at: file } of places) {
			if (!SCRIPTS.has(path.extname(file).toLowerCase())) continue;
			const stat = lstat(file);
			if (!stat?.isFile() || stat.size > SCRIPT_MAX_BYTES || onlyOnline(stat)) continue;
			try {
				const script = fs.readFileSync(file, "utf-8"), its = new CommandWords(script);
				if (TAKES_AWAY.test(script)) Object.assign(reach, { takes: true, hidden: true, further: true, moves: false });
				const inScript = wordsIn(its.text).flatMap((word) => placesIn(word, bases, its));
				reach.named.push(...inScript);
				if (WRITES.test(script)) reach.over.push(...inScript, ...bases.flatMap((base) => kindsWritten(script, base)));
			} catch { /* what can't be read here is covered like any other program */ }
		}
		if (WRITES.test(text)) reach.over.push(...places);
		const over = [...part.matchAll(/(?:\d?>>?|\bof=|(?:^|\s)(?:-o|--output|-outfile|-destination)[\s=])\s*("[^"]*"|'[^']*'|[^\s;|&<>()]+)/gi)].map(([, word]) => word!);
		if (IN_PLACE.test(program) || /(?:^|\s)(?:-i\S*|-pi\S*|--in-place\S*|--write|-y)(?=\s|$)/.test(part) && /^(?:sed|gsed|perl|ruby|prettier|awk|gawk|ffmpeg)$/i.test(program)) over.push(...(program.toLowerCase() === "ffmpeg" ? args.slice(-1) : args));
		reach.over.push(...over.flatMap(named));
		for (const word of over) aim(word, false);
		const moves = new RegExp(`^${MOVES.source}$`, "i").test(program), into = moves ? reach.onto : reach.over;
		if ((moves || COPIES.test(program)) && args.length > 1) {
			aim(args.at(-1)!, false);
			for (const { at: to } of named(args.at(-1)!)) {
				if (!lstat(to)?.isDirectory()) into.push({ at: to });
				else for (const word of args.slice(0, -1)) for (const from of named(word)) into.push(from.like ? { at: to, like: from.like } : { at: path.join(to, path.basename(from.at)) });
			}
		}
	}
	return bases;
}

/** Whether the folder has a name of this kind. */
export function namesLike(folder: string, like: string): boolean {
	try {
		return fs.readdirSync(folder).some((name) => path.matchesGlob(plain(name), plain(like)));
	} catch {
		return false;
	}
}

const SAME_IN_CAPITALS = process.platform === "win32" || process.platform === "darwin";
const plain = (at: string): string => (SAME_IN_CAPITALS ? at.toLowerCase() : at);
export const isBelow = (at: string, above: string): boolean => plain(at) === plain(above) || plain(at).startsWith(plain(above.endsWith(path.sep) ? above : above + path.sep));

/** Whether one of these is the file, a folder above it, or a pattern its name fits. */
export const reaches = (places: readonly Place[], file: string): boolean => places.some(({ at, like, deep }) => isBelow(file, at) && (like === undefined || path.matchesGlob(plain(deep ? path.basename(file) : path.relative(at, file).split(path.sep)[0]!), plain(like))));
