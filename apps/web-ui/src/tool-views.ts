import { MEMORY_RECALL_STEP } from "./memory-recall-display";
import { FORGET_STEP, LEARN_NOW_STEP } from "./memory-surface-copy";
import { EXXPERTS_GUIDE_TOOL_NAME, PERSISTENT_ROOM_FORGET_TOOL_NAME, PERSISTENT_ROOM_LEARN_NOW_TOOL_NAME } from "../../web-server/src/persistent-room-tool-policy";
import { byName } from "./by-name";

/**
 * Human chip labels for the remaining tools, matching the web_search /
 * fetch_url / mcp treatment: an emoji plus what the tool is doing in user
 * terms, never the internal tool name. Running gets the in-flight form, done
 * the finished form, and an error says the step did not happen. The spoken
 * lines of a voice turn (voice/filler.ts) read the same table, so what the
 * room shows and what it says never differ.
 */
export const GENERIC_TOOL_VIEWS: Record<string, { icon: string; running: string; done: string; failed: string }> = byName({
	bash: { icon: "⌨️", running: "Running command", done: "Ran command", failed: "Couldn't run command" },
	read: { icon: "📄", running: "Reading file", done: "Read file", failed: "Couldn't read file" },
	write: { icon: "✏️", running: "Writing file", done: "Wrote file", failed: "Couldn't write file" },
	edit: { icon: "✏️", running: "Editing file", done: "Edited file", failed: "Couldn't edit file" },
	ls: { icon: "📁", running: "Listing files", done: "Listed files", failed: "Couldn't list files" },
	find: { icon: "📁", running: "Finding files", done: "Looked for files", failed: "Couldn't look for files" },
	grep: { icon: "🔎", running: "Searching files", done: "Searched files", failed: "Couldn't search files" },
	read_skill: { icon: "🛠️", running: "Reading skill", done: "Read skill", failed: "Couldn't use the skill" },
	// The room's Attachments tools (persistent-room-shelf-tools.ts): a chip reading
	// "Read file" says what happened, where the raw name "read_file" only said
	// which tool did it.
	browser: { icon: "🌐", running: "Using the browser", done: "Used the browser", failed: "Couldn't use the browser" },
	read_file: { icon: "📄", running: "Reading file", done: "Read file", failed: "Couldn't read file" },
	search_file: { icon: "🔎", running: "Searching file", done: "Searched file", failed: "Couldn't search file" },
	memory_recall: { icon: "🗄️", ...MEMORY_RECALL_STEP },
	[PERSISTENT_ROOM_LEARN_NOW_TOOL_NAME]: { icon: "🗄️", ...LEARN_NOW_STEP },
	[PERSISTENT_ROOM_FORGET_TOOL_NAME]: { icon: "🗄️", ...FORGET_STEP },
	[EXXPERTS_GUIDE_TOOL_NAME]: { icon: "📖", running: "Looking in the guide", done: "Looked in the guide", failed: "Couldn't look in the guide" },
	kb_search: { icon: "📚", running: "Searching knowledge base", done: "Searched knowledge base", failed: "Couldn't search knowledge base" },
	artifact_list: { icon: "🗂️", running: "Listing artifacts", done: "Listed artifacts", failed: "Couldn't list artifacts" },
	artifact_read: { icon: "🗂️", running: "Reading artifact", done: "Read artifact", failed: "Couldn't read artifact" },
	artifact_write: { icon: "🗂️", running: "Writing artifact", done: "Wrote artifact", failed: "Couldn't write artifact" },
	artifact_write_html_deck: { icon: "🗂️", running: "Building deck", done: "Built deck", failed: "Couldn't build deck" },
	delegate_task: { icon: "🤝", running: "Handing off", done: "Handed off", failed: "Couldn't hand off" },
});

export function domainOf(url: string): string {
	try {
		return new URL(url).hostname.replace(/^www\./, "");
	} catch {
		return "";
	}
}
