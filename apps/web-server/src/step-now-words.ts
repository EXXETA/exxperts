import { MAKE_IMAGE_TOOL_NAME } from "./pictures/picture-words.js";
import { RUN_OUTSIDE_BOX_TOOL_NAME } from "./room-box/card-text.js";

/**
 * What a room at work does now, in a few words for its row in a list: "Reading casadorio.example". Never a command, a
 * search or what is typed into a page: a list is read over a shoulder, and the chat has the step in full.
 */
export interface StepNow {
	name: string;
	args: unknown;
}

const NAME_CHARS = 60;
const text = (value: unknown): string => (typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "");
const short = (words: string): string => (words.length > NAME_CHARS ? `${words.slice(0, NAME_CHARS - 1).trimEnd()}…` : words);
const lastPart = (path: unknown): string => short(text(path).split(/[\\/]/).filter(Boolean).at(-1) ?? "");

function siteOf(address: unknown): string {
	const given = text(address);
	if (!given || given === "about:blank") return "";
	try {
		return short(new URL(/^[a-z][a-z0-9+.-]*:/i.test(given) ? given : `https://${given}`).hostname.replace(/^www\./, ""));
	} catch {
		return "";
	}
}

/**
 * What the room does in its browser, from one step to the next: its own words for the job where it gave them, else what
 * the newest step is about. Undefined for a step that says nothing of a page. `page`: the address the browser shows.
 */
export function browserNowWords(args: Record<string, unknown>, page?: string): string | undefined {
	const site = siteOf(args.url ?? (Array.isArray(args.urls) ? args.urls[0] : undefined)) || siteOf(page);
	const doing = text(args.doing).slice(0, 80);
	if (args.action === "hand_over" || args.action === "close") return undefined;
	if (doing) return site ? `${doing} · ${site}` : doing;
	switch (args.action) {
		case "open": case "look": case "see": case "scroll": case "wait_for":
			if (Array.isArray(args.urls) && args.urls.length > 1) return `Reading ${args.urls.length} pages`;
			return site ? `Reading ${site}` : "Reading a web page";
		case "type": case "choose": case "upload": return site ? `Filling in a form on ${site}` : "Filling in a form";
		case "steps": case "click": case "press_key": return site ? `Working on ${site}` : "Working on a web page";
		default: return undefined;
	}
}

/** `page`: the address the room's browser shows, for a step that names none. Undefined for a step with no plain words of its own. */
export function stepNowWords(step: StepNow | undefined, page?: string): string | undefined {
	if (!step) return undefined;
	const args = (step.args && typeof step.args === "object" ? step.args : {}) as Record<string, unknown>;
	const named = (verb: string, name: string, bare: string): string => (name ? `${verb} ${name}` : bare);
	switch (step.name) {
		case "browser": return browserNowWords(args, page);
		case "fetch_url": return named("Reading", siteOf(args.url), "Reading a web page");
		case "web_search": return "Searching the web";
		case "read": return named("Reading", lastPart(args.path), "Reading a file");
		case "read_file": return named("Reading", lastPart(args.name), "Reading a file");
		case "search_file": return named("Looking through", lastPart(args.name), "Looking through the files");
		case "write": return named("Writing", lastPart(args.path), "Writing a file");
		case "edit": return named("Editing", lastPart(args.path), "Editing a file");
		case "ls": case "find": case "grep": return "Looking through the folder";
		case "bash": case RUN_OUTSIDE_BOX_TOOL_NAME: return "Running a command";
		case MAKE_IMAGE_TOOL_NAME: return Array.isArray(args.from) && args.from.length > 0 ? "Changing a picture" : "Making a picture";
		case "memory_recall": return "Looking in its memory";
		default: return undefined;
	}
}
