// Where memory is on the page, as the assistant's own rules name it. Each place the rules of a room that learns by
// itself name (with Memory on and with it off) is the name the page shows, taken from the page's constants, and each
// page part that shows it renders that constant: the Memory tab, the button that opens it, its History, its line to
// add a note, its Archived notes and Bring back, the Memory switch, and Room settings' Memory page. The rules say
// whether the switch is on now, and never send the user to plain "Memory" for what sits in the Memory tab. The
// archive is spoken of as it is: the room doesn't start with archived notes, can still look them up, and the user can
// bring one back. Offline: no server, no provider.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const tempHome = fs.mkdtempSync(path.join(os.tmpdir(), "memory-places-home-"));
const tempAgentsRoot = fs.mkdtempSync(path.join(os.tmpdir(), "memory-places-root-"));
process.env.HOME = tempHome;
process.env.USERPROFILE = tempHome;
process.env.EXXETA_PERSISTENT_AGENTS_ROOT = tempAgentsRoot;

const { createPersistentAgentFromScaffoldInput, buildPersistentAgentBootContext } = await import("../src/persistent-agents.js");
const { setMemoryOn } = await import("../src/memory-switch.js");
const page = await import("../../web-ui/src/memory-surface-copy.js");

const webUi = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "web-ui", "src");
const sourceOf = (file: string) => fs.readFileSync(path.join(webUi, file), "utf-8");

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}
function pass(name: string): void {
	console.log(`  ok  ${name}`);
}

try {
	// Each name the rules use, and the page part that shows it from the same constant.
	const PLACES: Array<{ name: string; constant: string; shownIn: string[] }> = [
		{ name: `${page.MEMORY_TAB_LABEL} tab`, constant: "MEMORY_TAB_LABEL", shownIn: ["components/memory-tab.tsx"] },
		{ name: page.FILES_AND_MEMORY_LABEL, constant: "FILES_AND_MEMORY_LABEL", shownIn: ["App.tsx"] },
		{ name: page.MEMORY_HISTORY_LABEL, constant: "MEMORY_HISTORY_LABEL", shownIn: ["components/memory-tab.tsx"] },
		{ name: page.ADD_NOTE_LINE_LABEL, constant: "ADD_NOTE_LINE_LABEL", shownIn: ["components/memory-notes.tsx"] },
		{ name: page.ARCHIVED_NOTES_LABEL, constant: "ARCHIVED_NOTES_LABEL", shownIn: ["components/memory-notes.tsx"] },
		{ name: page.BRING_BACK_LABEL, constant: "BRING_BACK_LABEL", shownIn: ["components/memory-notes.tsx"] },
		{ name: `${page.MEMORY_SWITCH_LABEL} switch`, constant: "MEMORY_SWITCH_LABEL", shownIn: ["components/memory-switch.tsx"] },
		{ name: `${page.ROOM_SETTINGS_LABEL}, ${page.ROOM_SETTINGS_MEMORY_PAGE_LABEL}`, constant: "ROOM_SETTINGS_MEMORY_PAGE_LABEL", shownIn: ["components/RoomSettingsModal.tsx"] },
		{ name: page.ROOM_SETTINGS_LABEL, constant: "ROOM_SETTINGS_LABEL", shownIn: ["App.tsx", "components/RoomSettingsModal.tsx"] },
	];
	for (const place of PLACES) {
		for (const file of place.shownIn) assert(new RegExp(`\\b${place.constant}\\b`).test(sourceOf(file).replace(/^import[^;]*;$/gm, "")), `${file} shows ${JSON.stringify(place.name)} from the page's constant ${place.constant}`);
	}
	pass("each place's name is the page's own constant, and the page part that shows it renders that constant");

	const room = createPersistentAgentFromScaffoldInput({ displayName: "Places Room", userName: "Alice Example", preferredUserAddress: "Alice" }).agent.agentId;
	const rulesOf = () => buildPersistentAgentBootContext({ agentId: room, conversationId: "conv_places", sessionId: null, model: { provider: "openai-compatible", model: "gpt-5.5" } as any }).layers.filter((layer) => layer.id === "l0" || layer.id === "l1a").map((layer) => layer.content).join("\n");
	for (const on of [true, false]) {
		setMemoryOn(room, on);
		const rules = rulesOf();
		const state = on ? "on" : "off";
		for (const place of PLACES) assert(rules.includes(place.name), `with Memory ${state} the rules name ${JSON.stringify(place.name)} as the page does`);
		// "in Memory" alone reads as Room settings' Memory page: the notes, their history and Add a note are in the Memory tab.
		const bare = rules.match(/\bin Memory\b(?! tab)[^\n]{0,60}/g) ?? [];
		assert(bare.length === 0, `with Memory ${state} no rule sends the user to plain "Memory", got ${JSON.stringify(bare)}`);
		assert(rules.includes(`the ${page.MEMORY_SWITCH_LABEL} switch under the message box (on a phone, in the model's panel) is ${state}`), `with Memory ${state} the rules say the switch is ${state} now`);
		assert(!rules.includes(`switch under the message box (on a phone, in the model's panel) is ${on ? "off" : "on"}`), `with Memory ${state} no rule says the switch is ${on ? "off" : "on"}`);
		// The archive as it is: not in front of the room at the start, still found by a look-up, and brought back by the user.
		assert(/Archived notes are not among the notes you start with/.test(rules) && /you can still look them up/.test(rules) && rules.includes(`${page.BRING_BACK_LABEL} under ${page.ARCHIVED_NOTES_LABEL} in the ${page.MEMORY_TAB_LABEL} tab`), `with Memory ${state} the rules say what the archive is and how a note comes back`);
	}
	pass("with Memory on and off, the rules name each place as the page does, say the switch's state now, and speak of the archive as it is");

	console.log("memory-places smoke passed");
} finally {
	fs.rmSync(tempHome, { recursive: true, force: true });
	fs.rmSync(tempAgentsRoot, { recursive: true, force: true });
}
