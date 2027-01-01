import fs from "node:fs";
import path from "node:path";

import { connectorSearchPath } from "../connector-search-path.js";
import { ASK_FOR_COMPUTER_TOOL_NAME, RUN_OUTSIDE_BOX_TOOL_NAME } from "./card-text.js";

/**
 * A program a command needs that this computer hasn't got, inside the room's
 * protection or outside it. An AI took that for a refusal and asked to run the
 * same outside, or handed the installing to the person. So the command's own
 * answer says that it is missing, and where it can be had: in a small computer
 * of the room's own, where the room may ask for one.
 */

/** Whether the room can ask for a computer of its own now: it may, or the person said Not now to one in this chat. */
export type ComputerWay = "ask" | "declined";

const NAME = /^[A-Za-z0-9][\w.+-]{0,39}$/;
/** Python and pip have lines of their own about how this room gets them. */
const TOLD_ELSEWHERE = /^(?:python|pip)[\d.]*$/;
const SYSTEM_FOLDERS = ["/bin", "/sbin", "/usr/bin", "/usr/sbin"];
const SHOWN = 4;

const runs = (file: string): boolean => {
	try {
		fs.accessSync(file, fs.constants.X_OK);
		return fs.statSync(file).isFile();
	} catch {
		return false;
	}
};

/** Whether this computer has the program. Also looked for where the app itself doesn't find it, as when it was started from the Dock: there the person has it, and nothing is said. */
export const onThisComputer = (program: string, search?: string): boolean =>
	[search, connectorSearchPath()].flatMap((folders) => (folders ?? "").split(":").filter(Boolean)).concat(SYSTEM_FOLDERS).some((folder) => runs(path.join(folder, program)));

// Each says a name after it looked for a program: the shells, `which`, `env`, and Pandoc, which starts another for a PDF.
const SAYS_MISSING = [
	/(?:^|[\s:])([^\s:]+): command not found$/,
	/^\S+: (?:line )?\d+: ([^\s:]+): not found$/,
	/\bcommand not found: (\S+)$/,
	/^(?:\/\S*\/)?which: no (\S+) in /,
	/^env: [‘'"]?([^\s:’'"]+)[’'"]?: No such file or directory$/,
	/^(\S+) not found\. Please select a different --pdf-engine/,
];
/** The program a line of output calls missing. */
export function calledMissing(line: string): string | undefined {
	for (const says of SAYS_MISSING) {
		const name = says.exec(line.trim())?.[1];
		if (name !== undefined && NAME.test(name)) return name;
	}
	return undefined;
}

const LOOKS_FOR = /(?:^|[\s;&|(!])(?:command\s+-[vV]|which|type|hash|whereis)((?:[ \t]+(?!\d?[<>])[^\s;&|()<>]+)+)/g;
const EACH_OF = /\bfor\s+(\w+)\s+in\s+([^;\n]+?)\s*[;\n]/g;
/** The programs a command only looks for: what it says when there is none is its own, and often nothing. */
function lookedFor(command: string): string[] {
	const lists = new Map([...command.matchAll(EACH_OF)].map(([, name, words]) => [name, words!.split(/\s+/)]));
	return [...command.matchAll(LOOKS_FOR)].flatMap(([, words]) => words!.trim().split(/\s+/)).flatMap((word) => {
		const plain = word.replace(/^["']|["']$/g, "");
		return lists.get(/^\$\{?(\w+)\}?$/.exec(plain)?.[1] ?? "") ?? [plain];
	});
}

/** What the command needed or looked for that isn't on this computer: `said` are the names its output calls missing. */
export function missingPrograms(command: string, said: readonly string[], search?: string): string[] {
	const named = [...said, ...lookedFor(command)].filter((name) => NAME.test(name) && !TOLD_ELSEWHERE.test(name) && !SHELL_OWN.has(name));
	return [...new Set(named)].filter((name) => !onThisComputer(name, search)).slice(0, SHOWN);
}

const listed = (names: readonly string[]): string => (names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]} aren't` : `${names[0]} isn't`);

/** Where a missing program can be had, for the model. */
function wayTo(names: readonly string[], way: ComputerWay | null): string {
	const it = names.length > 1 ? "one of them" : "it";
	if (way === "ask") return `If the job needs ${it} and pip can't bring it, call ${ASK_FOR_COMPUTER_TOOL_NAME} now, before you say it can't be done: the person can give this room a small computer of its own, where you install it. Don't leave the installing to the person.`;
	if (way === "declined") return `The person said Not now to a small computer for this room, where it could be installed: call ${ASK_FOR_COMPUTER_TOOL_NAME} again only if they ask for that now. Otherwise do the job another way, or say what is missing.`;
	return "Do the job another way, or say what is missing.";
}

/** What the model reads after a command that missed a program. */
export const missingProgramLine = (names: readonly string[], way: ComputerWay | null): string =>
	`${listed(names)} on this computer, inside this room's protection or outside it. ${wayTo(names, way)}`;

/** The shell's own words, which are no files. */
const SHELL_OWN = new Set([".", ":", "[", "[[", "alias", "bg", "bind", "break", "builtin", "case", "cd", "command", "continue", "declare", "dirs", "do", "done", "echo", "elif", "else", "esac", "eval", "exec", "exit", "export", "false", "fc", "fg", "fi", "for", "function", "getopts", "hash", "history", "if", "in", "jobs", "kill", "let", "local", "popd", "printf", "pushd", "pwd", "read", "readonly", "return", "select", "set", "shift", "shopt", "source", "test", "then", "time", "times", "trap", "true", "type", "typeset", "ulimit", "umask", "unalias", "unset", "until", "wait", "while"]);
/** Steps that bring no program, so the one after them is judged too. */
const BRINGS_NOTHING = new Set(["cd", "echo", "export", "printf", "pwd", "set", "true", "umask", "mkdir", "ls", "cat"]);

/**
 * The program a command outside the box would fail on at once, because this
 * computer hasn't got it. Only what is plain is judged: with another way in the
 * command (`||`), a script's own words, or a step before that may bring the
 * program, the person decides as before.
 */
export function cantStart(command: string): string | null {
	// What stands in quotes is words, never a step.
	const plain = command.replace(/'[^']*'|"[^"`$\\]*"/g, "''");
	if (/\|\||[`(){}\\"]|<<|\n/.test(plain)) return null;
	for (const step of plain.split(/&&|[;|&]/)) {
		const words = step.trim().split(/\s+/);
		while (/^\w+=\S*$/.test(words[0] ?? "")) words.shift();
		const program = words[0] ?? "";
		if (program === "" || BRINGS_NOTHING.has(program)) continue;
		if (SHELL_OWN.has(program) || TOLD_ELSEWHERE.test(program)) return null;
		if (!NAME.test(program) && !/^\/[\w.+/-]*\w$/.test(program)) return null;
		const name = path.basename(program);
		return (path.isAbsolute(program) && runs(program)) || onThisComputer(name) ? null : name;
	}
	return null;
}

/** What the model reads in place of a question to run such a command outside. */
export const cantStartLine = (program: string, way: ComputerWay | null): string =>
	`Nothing ran and nobody was asked: ${program} isn't on this computer, so it can't run outside the room either. ${wayTo([program], way)} Don't call ${RUN_OUTSIDE_BOX_TOOL_NAME} for it again.`;
