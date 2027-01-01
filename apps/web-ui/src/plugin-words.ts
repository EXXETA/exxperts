/** What the pages say of plugins, a sentence at a time. */
import type { PluginAddedAnswer, PluginReview } from "./plugins-api";
import { listOf, plural, t } from "./words";

const skills = (count: number): string => plural(count, "{n} skill|{n} skills");
const connectors = (count: number): string => plural(count, "{n} connector|{n} connectors");
/** "“letters” and “calls”", each by its name. */
export const quoted = (names: readonly string[]): string => listOf(names.map((name) => t("“{name}”", { name })));
/** "3 skills and 1 connector"; what there is none of isn't named. */
export const pluginHolds = (skillCount: number, connectorCount: number): string => listOf([skillCount > 0 ? skills(skillCount) : "", connectorCount > 0 ? connectors(connectorCount) : ""].filter(Boolean)) || "Nothing left of it";

export const PLUGIN_WORDS = {
	kicker: "Plugins",
	lead: "Choose what you want of it before you add it.",
	leadInRoom: (room: string) => `What you choose is switched on in ${room} at once.`,
	foundIn: (count: number, source: string) => `${count === 1 ? "1 plugin" : `${count} plugins`} found in ${source}`,
	singles: (count: number) => (count === 1 ? "Or its 1 skill by itself" : `Or its ${count} skills one by one`),
	filter: "Find a plugin",
	noneNamed: "No plugin of that name here.",
	elsewhere: "In another repository",
	added: "✓ Added",
	loading: "Reading the plugin…",
	skills: "Skills",
	connectors: "Connectors",
	state: {
		kept: "You have it. Leave it switched on here to bring it up to date.",
		changed: "You changed this one, so it stays as it is. Switch it on here to replace your changes.",
		taken: "You already have another skill with this name, so this one can't be added.",
	},
	hidden: "Its text has characters that don't show. Read it closely before you add it.",
	have: (name: string) => (name ? `You already have it as “${name}”.` : "You already have it."),
	programUpdates: (name: string) => `You have it as “${name}”. Leave it switched on here to bring its program up to date.`,
	programChanged: (name: string) => `You have it as “${name}”. What it runs has changed. Leave it switched on here to bring its program up to date.`,
	addressChanged: (name: string) => `You have it as “${name}”, and it stays as it is. This version has it at another address:`,
	read: (name: string) => `Read ${name}`,
	files: (count: number, scripts: boolean) => (scripts ? plural(count, "{n} file, with scripts|{n} files, with scripts") : plural(count, "{n} file|{n} files")),
	addIt: (name: string) => `Add ${name}`,
	trustSkills: "Skills tell your rooms' assistant what to do. Add only plugins from people you trust.",
	trustScripts: "Some of the skills have scripts. They run only in rooms where commands are on.",
	leftOut: (left: PluginReview["leftOut"]): string | null => {
		const parts = [
			left.startsByItself ? "programs that would start by themselves" : null,
			left.helpers > 0 ? (left.helpers === 1 ? "1 helper made for another app" : `${left.helpers} helpers made for another app`) : null,
			left.connectors.length > 0 ? (left.connectors.length === 1 ? `the connector ${left.connectors[0]}, which has no address yet` : `${left.connectors.length} connectors without an address`) : null,
			left.other ? "parts only another app can show" : null,
		].filter((one): one is string => one !== null);
		return parts.length > 0 ? `Not added: ${listOf(parts)}.` : null;
	},
	versionLabel: "Version",
	madeBy: "Made by",
	versionBy: (version: string, author: string | null) => (author ? `${version}, made by ${author}` : version),
	by: (author: string) => `made by ${author}`,
	version: (version: string) => `Version ${version}`,
	/** `file`: from an opened file, which only its name ties to the one they have. */
	newer: (now: string | null, then: string | null, file: boolean) => [now && then && now !== then ? `You have version ${then}. This is version ${now}.` : "You have this plugin. Updating brings what is switched on here up to date.", file && "Update it only if this file comes from the same people as the one before."].filter(Boolean).join(" "),
	add: "Add",
	adding: "Adding…",
	update: "Update",
	updating: "Updating…",
	startsInRooms: "It starts in the rooms where you switch it on, not now.",
	startInRooms: "They start in the rooms where you switch them on, not now.",
	cancel: "Cancel",
	back: "Back to Skills",
	backToFound: "Back to what was found",
	addedNotice: (added: Pick<PluginAddedAnswer, "title" | "skills" | "connectors">) => (added.skills.length + added.connectors.length === 0 ? `Nothing of “${added.title}” was added.` : `Added ${pluginHolds(added.skills.length, added.connectors.length)} from “${added.title}”.`),
	updatedNotice: (added: Pick<PluginAddedAnswer, "title" | "skills" | "connectors">) => (added.skills.length + added.connectors.length === 0 ? `Nothing of “${added.title}” was updated.` : `Updated “${added.title}”: ${pluginHolds(added.skills.length, added.connectors.length)}.`),
	addedInRoom: (added: Pick<PluginAddedAnswer, "title" | "skills" | "connectors">, room: string, off: readonly string[]) => `Added ${pluginHolds(added.skills.length, added.connectors.length)} from “${added.title}” to ${room}.${off.length > 0 ? ` ${quoted(off)} couldn't be switched on. Try again in the room's settings.` : ""}${added.connectors.length > 0 ? " A connector may want you to sign in first, under Connectors." : ""}`,
	does: "What it does",
	usedIn: "Used in",
	noRoom: "No room yet",
	/** Beside a room that has only some of its parts on. */
	partOn: (on: number, all: number) => t("{on} of {all} on", { on, all }),
	notSwitched: (room: string, names: readonly string[], on: boolean) => `${quoted(names)} couldn't be switched ${on ? "on" : "off"} in ${room}. Try again in the room's settings.`,
	roomsLine: "A room you choose gets all of its skills and connectors. You can switch each one in the room's settings.",
	from: "From",
	aFile: t("A file"),
	addedOn: "Added",
	newerLabel: "Newer version",
	newerLine: "Shows what its repository has now. Nothing changes before you say so.",
	newerFileLine: "Open the newer file under Add skill, Upload a file. It takes the place of this one.",
	look: "Check now",
	looking: "Checking…",
	gone: (title: string) => `“${title}” isn't in its repository anymore.`,
	remove: "Remove plugin",
	removeIt: "Remove",
	removing: "Removing…",
	removeLine: (changed: readonly string[]) => (changed.length === 0 ? "Removes its skills and connectors too. Rooms that use them stop using them." : changed.length === 1 ? "Removes its skills and connectors too. The skill you changed stays." : "Removes its skills and connectors too. The skills you changed stay."),
	removeQuestion: (title: string, changed: readonly string[]) => ({ title: `Remove ${title}?`, body: `Its skills and connectors go with it, and what you filled in for them. Rooms that use them stop using them.${changed.length === 0 ? "" : ` ${quoted(changed)} ${changed.length === 1 ? "stays as a skill of your own, because you changed it." : "stay as skills of your own, because you changed them."}`}`, confirmLabel: "Remove", danger: true as const }),
	removed: (title: string, kept: readonly string[]) => `Removed “${title}”.${kept.length === 0 ? "" : ` ${quoted(kept)}, which you changed, ${kept.length === 1 ? "is now a skill of your own." : "are now skills of your own."}`}`,
} as const;
