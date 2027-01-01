/**
 * What a connector from outside will do, in the lines a person reads before saying yes: the address or the whole command,
 * each setting or header it is started with, and the folder it starts in. All of it is shown, as any of it can decide what
 * runs, and shown so that it can't read as something else: what the person fills in stands as its label in brackets,
 * with the value that came along for it, a place of the package's own by what it is, and a character that doesn't show by its number. Browser-safe.
 */
import { shownWord } from "./connector-command.js";
import type { ConnectorSetup, SetupField } from "./connector-setup.js";

/** Characters that take no room, or turn the direction the rest is read in. */
const HIDDEN = /[\p{Cc}\p{Cf}\u2028\u2029\u115f\u1160\u3164\uffa0\ufe00-\ufe0f\u{e0100}-\u{e01ef}]/gu;
const byNumber = (text: string): string => text.replace(HIDDEN, (char) => `[U+${char.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")}]`);

/** Whether `text` reads as what it is wherever it stands on one line. */
export const showsWhole = (text: string): boolean => text === text.trim() && text.search(HIDDEN) === -1;

/** A name or a sentence from outside without what could make it read as another; what joins letters or pictures stays. */
export const withoutHidden = (text: string): string => text.replace(/(?![\u200c\u200d\ufe0f])[\p{Cf}\u2028\u2029\u115f\u1160\u3164\uffa0]/gu, "");

const OWN_FOLDER = /\$\{(?:__dirname|(?:[A-Z0-9]+_)*PLUGIN_ROOT)\}/g;
const OWN_DATA = /\$\{(?:[A-Z0-9]+_)*PLUGIN_DATA\}/g;

export interface ShownSetup {
	/** The web address, or the command with all that follows it. */
	line: string;
	/** Each as `NAME=value`, a header as `Name: value`. */
	settings: string[];
	/** The folder it starts in, where it names one. */
	folder: string | null;
}

export function shownSetup({ url, command = "", args = [], env = {}, headers = {}, cwd, fields = [] }: Partial<ConnectorSetup>): ShownSetup {
	const finds = [...fields].sort((a: SetupField, b: SetupField) => b.find.length - a.find.length);
	const shown = (text: string): string => {
		let left = text, out = "";
		// Each gap where it stands, so a label that looks like another gap stays a label.
		while (left) {
			const next = finds.map((field) => ({ field, at: left.indexOf(field.find) })).filter(({ at }) => at !== -1).sort((a, b) => a.at - b.at)[0];
			const plain = next ? left.slice(0, next.at) : left;
			// A file of its own is named as seen from there.
			out += byNumber(plain.replace(OWN_FOLDER, (_, at: number) => (/^[\\/]./.test(plain.slice(at).replace(/^\$\{[^}]*\}/, "")) ? "\0" : "[its own folder]")).replace(/\0[\\/]/g, "").replace(OWN_DATA, "[its own data folder]"));
			if (next) out += `[${byNumber(next.field.label)}${next.field.value && !next.field.kept ? `: ${byNumber(next.field.value)}` : ""}]`;
			left = next ? left.slice(next.at + next.field.find.length) : "";
		}
		return out;
	};
	/** In quotes where a terminal would want them: what one argument is and what are two decides what runs. */
	const word = (text: string): string => shownWord(shown(text), finds.reduce((bare, { find }) => bare.replaceAll(find, ""), text.replace(OWN_FOLDER, "").replace(OWN_DATA, "")));
	return {
		line: url ? shown(url) : [command, ...args].map(word).join(" "),
		settings: url ? Object.entries(headers).map(([name, value]) => `${byNumber(name)}: ${shown(value)}`) : Object.entries(env).map(([name, value]) => `${byNumber(name)}=${shown(value)}`),
		folder: !url && cwd ? shown(cwd) : null,
	};
}
