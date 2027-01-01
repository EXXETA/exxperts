/**
 * Reads a plugin: skills, commands and connectors that belong together, in one folder of a repository or a zip. Every
 * maker of assistants lays it out a little differently (the open format's plugin.json at its top and mcp.json; or a
 * folder like .x-plugin with the manifest, .mcp.json and a marketplace.json that lists many), so all are read by what
 * they say, not by whose they are. A zip of several skills with no manifest is read as one too.
 *
 * Reading only: nothing here runs, and no path is followed out of the folder. What exxperts has no use for (programs
 * that start by themselves at certain moments, above all) is counted, so the page can say it stays behind.
 */
import fs from "node:fs";
import path from "node:path";
import { type ConnectorSetup, readConnectorEntry, type SetupField, shownField } from "../connector-setup.js";
import { withoutHidden } from "../connector-shown.js";
import { parseSkillFrontmatter, offeredRepoSkills, readRegularFileWithin, scanRepoSkills, walkFiles } from "../skills-repo-fetch.js";

/** What a plugin's own words are cut to on the page. */
const MOST = { title: 100, line: 400, skills: 200, connectors: 60, plugins: 500 } as const;

export interface PluginConnector {
	/** Its name in the plugin, by which an update finds it again. */
	key: string;
	setup: ConnectorSetup;
	/** It runs something that lies in the plugin, so the plugin's files are kept. */
	needsFiles: boolean;
}

/** `path`: the skill's folder, or a command's file, from the checkout's top. */
export interface PluginPart {
	kind: "skill" | "command";
	path: string;
}

export interface PluginRead {
	/** Its folder, from the checkout's top; empty for the top itself. */
	path: string;
	name: string;
	title: string;
	version: string | null;
	description: string | null;
	author: string | null;
	website: string | null;
	parts: PluginPart[];
	connectors: PluginConnector[];
	/** What stays behind, by its kind. */
	leftOut: { helpers: number; startsByItself: boolean; connectors: string[]; other: boolean };
}

/** One a list of plugins names in another repository. */
export interface PluginElsewhere { name: string; title: string; description: string | null; address: string }
export interface PluginsFound { plugins: PluginRead[]; elsewhere: PluginElsewhere[] }

type Fields = Record<string, unknown>;
const isFields = (value: unknown): value is Fields => typeof value === "object" && value !== null && !Array.isArray(value);
const line = (value: unknown, most: number): string | null => (typeof value === "string" && value.trim() ? withoutHidden(value).replace(/\s+/g, " ").trim().slice(0, most) || null : null);
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : value === undefined || value === null ? [] : [value]);

/** The plugin's folder and the one it may keep things in, as each format writes them. */
export const PLUGIN_ROOT = /\$\{(?:[A-Z0-9]+_)*PLUGIN_ROOT\}/g;
export const PLUGIN_DATA = /\$\{(?:[A-Z0-9]+_)*PLUGIN_DATA\}/g;
const OWN_PLACE = /^\$\{(?:[A-Z0-9]+_)*PLUGIN_(?:ROOT|DATA)\}$/;

function jsonAt(root: string, relative: string): unknown {
	const text = readRegularFileWithin(root, path.join(root, relative));
	if (text === null || text.length > 2_000_000) return undefined;
	try {
		return JSON.parse(text.replace(/^\uFEFF/, ""));
	} catch {
		return undefined;
	}
}

const isDir = (dir: string): boolean => {
	try {
		return fs.lstatSync(dir).isDirectory();
	} catch {
		return false;
	}
};

/** A folder's or file's path in the checkout, from `base` in it; null when it would leave it. */
function within(base: string, written: unknown): string | null {
	if (typeof written !== "string" || written.includes("\0") || path.isAbsolute(written) || /^[A-Za-z]:/.test(written)) return null;
	const joined = path.posix.normalize(path.posix.join(base || ".", written.replaceAll("\\", "/"))).replace(/\/+$/, "");
	return joined === ".." || joined.startsWith("../") ? null : joined === "." ? "" : joined;
}

const MANIFEST_DIR = /^\.[a-z]+-plugin$/;
/** The folders of a plugin that may hold its manifest, the format most plugins are written for first. */
function manifestDirs(root: string, at: string): string[] {
	try {
		return fs.readdirSync(path.join(root, at), { withFileTypes: true }).filter((entry) => entry.isDirectory() && MANIFEST_DIR.test(entry.name)).map((entry) => entry.name).sort((a, b) => Number(b === ".claude-plugin") - Number(a === ".claude-plugin") || a.localeCompare(b));
	} catch {
		return [];
	}
}

/** The manifests in a folder, each filling what the one before leaves out. */
function manifestAt(root: string, at: string): Fields | null {
	const open = jsonAt(root, path.posix.join(at, "plugin.json"));
	const found = [...(isFields(open) && typeof open.name === "string" ? [open] : []), ...manifestDirs(root, at).map((dir) => jsonAt(root, path.posix.join(at, dir, "plugin.json"))).filter(isFields)];
	return found.length > 0 ? Object.assign({}, ...found.reverse()) as Fields : null;
}

/** The skills in a folder: itself, or each folder right inside it. */
function skillsIn(root: string, dir: string): string[] {
	if (readRegularFileWithin(root, path.join(root, dir, "SKILL.md")) !== null) return [dir];
	try {
		return fs.readdirSync(path.join(root, dir), { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => path.posix.join(dir, entry.name)).filter((one) => readRegularFileWithin(root, path.join(root, one, "SKILL.md")) !== null).sort();
	} catch {
		return [];
	}
}

function commandsIn(root: string, at: string): string[] {
	const place = path.join(root, at);
	if (at.toLowerCase().endsWith(".md")) return readRegularFileWithin(root, place) === null ? [] : [at];
	return isDir(place) ? walkFiles(place).filter((file) => file.toLowerCase().endsWith(".md") && !/(?:^|\/)readme\.md$/i.test(file)).sort().map((file) => path.posix.join(at, file)) : [];
}

/** What a plugin asks the person for by itself, which its connectors name as `${user_config.key}`. */
function askedFields(manifest: Fields): SetupField[] {
	return Object.entries(isFields(manifest.userConfig) ? manifest.userConfig : {}).filter((one): one is [string, Fields] => isFields(one[1])).map(([key, about]) => shownField({
		find: `\${user_config.${key}}`,
		label: line(about.title, MOST.title) ?? key,
		...(line(about.description, 300) ? { hint: line(about.description, 300)! } : {}),
		secret: about.sensitive === true,
		...(about.required === true ? {} : { optional: true as const }),
		...(["string", "number", "boolean"].includes(typeof about.default) ? { value: String(about.default) } : {}),
		...(about.type === "boolean" ? { kind: "yes-no" as const } : about.type === "number" ? { kind: "number" as const } : about.type === "directory" ? { kind: "folder" as const } : about.type === "file" ? { kind: "file" as const } : {}),
	}));
}

function connectorsOf(root: string, at: string, manifest: Fields): { connectors: PluginConnector[]; leftOut: string[] } {
	const named = list(manifest.mcpServers);
	// The fixed places count beside what the manifest names; the same connector twice is one.
	const blocks = [...named, "./.mcp.json", "./mcp.json"].map((one) => {
		if (isFields(one)) return one;
		const file = within(at, one);
		return file !== null && file.endsWith(".json") ? jsonAt(root, file) : undefined;
	}).filter(isFields).map((block) => (isFields(block.mcpServers) ? block.mcpServers : isFields(block.mcp_servers) ? block.mcp_servers : block));
	const asked = askedFields(manifest);
	const connectors = new Map<string, PluginConnector>();
	const leftOut = new Set<string>(named.filter((one): one is string => typeof one === "string" && /\.(?:mcpb|dxt)$/i.test(one)).map((one) => path.posix.basename(one)));
	for (const block of blocks) for (const [key, entry] of Object.entries(block)) {
		if (key.startsWith("$") || connectors.has(key)) continue;
		let setup = readConnectorEntry(key, entry);
		if (!setup) {
			// A place for one the company is to fill in: there is nothing to add.
			if (isFields(entry)) leftOut.add(key);
			continue;
		}
		// Arguments may name files as seen from the plugin's own folder.
		if (setup.command && !setup.cwd && setup.args?.some((arg) => /^\.\.?(?:\/|$)/.test(arg))) setup = { ...setup, cwd: "${PLUGIN_ROOT}" };
		const words = [setup.command, setup.cwd, ...(setup.args ?? []), ...Object.values(setup.env ?? {})].filter((one): one is string => one !== undefined);
		const relative = (one: string | undefined): boolean => one !== undefined && /^\.\.?(?:\/|$)/.test(one);
		// A program outside the plugin's own folder isn't its to start.
		if ((relative(setup.command) && within(at, setup.command) === null) || (setup.cwd && relative(setup.cwd) && within("", setup.cwd) === null) || (relative(setup.command) && within("", setup.command) === null)) { leftOut.add(key); continue; }
		const needsFiles = !setup.url && (words.some((one) => one.search(PLUGIN_ROOT) !== -1) || relative(setup.command) || relative(setup.cwd) || (setup.args ?? []).some((arg) => relative(arg) && fs.existsSync(path.join(root, at, arg))));
		const marks = [...words, setup.url ?? "", ...Object.values(setup.headers ?? {})].join("\n");
		// The folder being worked in is something only the person can say: a connector serves every room.
		const fields = setup.fields.filter((field) => !OWN_PLACE.test(field.find) && !field.find.startsWith("${user_config.")).map((field) => (/^\$\{(?:[A-Z]+_)?PROJECT_DIR\}$/.test(field.find) ? { find: field.find, label: "The folder it works in", secret: false, kind: "folder" as const } : field));
		connectors.set(key, { key, setup: { ...setup, fields: [...asked.filter((field) => marks.includes(field.find)), ...fields] }, needsFiles });
	}
	return { connectors: [...connectors.values()].slice(0, MOST.connectors), leftOut: [...leftOut].slice(0, MOST.connectors) };
}

/** `listed`: what a list of plugins says of it, which counts where its own manifest is silent. */
function readPlugin(root: string, at: string, listed: Fields = {}): PluginRead | null {
	const own = manifestAt(root, at);
	if (!own && Object.keys(listed).length === 0) return null;
	const manifest: Fields = { ...listed, ...own };
	const face = isFields(manifest.interface) ? manifest.interface : {};
	const name = line(manifest.name, 64) ?? (path.posix.basename(at) || "plugin");
	const words = name.replace(/[-_.]+/g, " ").trim();
	// A list that says itself which skills are in it means those alone: several entries may share one folder.
	const said = [...list(own?.skills), ...list(listed.skills)].map((one) => within(at, one)).filter((one) => one !== null);
	const skills = [...new Set([...(listed.skills && !own ? [] : skillsIn(root, path.posix.join(at, "skills"))), ...said.flatMap((dir) => skillsIn(root, dir))])];
	if (skills.length === 0 && readRegularFileWithin(root, path.join(root, at, "SKILL.md")) !== null) skills.push(at);
	const commandPlaces = list(manifest.commands).flatMap((one) => (isFields(one) ? Object.values(one).map((each) => (isFields(each) ? each.source : each)) : [one])).map((one) => within(at, one)).filter((one) => one !== null);
	const commands = [...new Set([path.posix.join(at, "commands"), ...commandPlaces].flatMap((one) => commandsIn(root, one)))];
	// Many commands only start the skill of the same name.
	const skillNames = new Set(skills.map((one) => path.posix.basename(one)));
	const parts: PluginPart[] = [...skills.map((one) => ({ kind: "skill" as const, path: one })), ...commands.filter((one) => !skillNames.has(path.posix.basename(one, ".md"))).map((one) => ({ kind: "command" as const, path: one }))].slice(0, MOST.skills);
	const { connectors, leftOut } = connectorsOf(root, at, manifest);
	const hooks = manifest.hooks;
	const website = [manifest.homepage, isFields(manifest.repository) ? manifest.repository.url : manifest.repository].map((one) => line(one, 300)).find((one) => one !== null && /^https:\/\//.test(one)) ?? null;
	return {
		path: at,
		name,
		title: line(manifest.displayName, MOST.title) ?? line(face.displayName, MOST.title) ?? words.charAt(0).toUpperCase() + words.slice(1),
		version: line(manifest.version, 40),
		description: line(manifest.description, MOST.line) ?? line(face.shortDescription, MOST.line),
		author: isFields(manifest.author) ? line(manifest.author.name, MOST.title) : line(manifest.author, MOST.title),
		website,
		parts,
		connectors,
		leftOut: {
			helpers: commandsIn(root, path.posix.join(at, "agents")).length,
			startsByItself: fs.existsSync(path.join(root, at, "hooks", "hooks.json")) || (isFields(hooks) ? Object.keys(hooks).length > 0 : list(hooks).length > 0),
			connectors: leftOut,
			other: manifest.lspServers !== undefined || manifest.apps !== undefined,
		},
	};
}

const holdsSomething = (plugin: PluginRead): boolean => plugin.parts.length + plugin.connectors.length > 0;

/** Where a listed plugin lies when it isn't in this repository, as the address a scan takes. */
function addressOf(source: unknown): string | null {
	if (!isFields(source)) return null;
	const url = typeof source.repo === "string" && /^[\w.-]+\/[\w.-]+$/.test(source.repo) ? `https://github.com/${source.repo}` : typeof source.url === "string" && /^https:\/\//.test(source.url) ? source.url : null;
	const ref = [source.sha, source.ref].find((one): one is string => typeof one === "string" && /^[\w./-]+$/.test(one));
	return url && url.length < 500 ? `${url.replace(/#.*$/, "")}${ref ? `#${ref}` : ""}` : null;
}

/** Every plugin in a checkout: those a list in it names, else the one it is, else those in its folders. */
export function findPlugins(root: string): PluginsFound {
	const plugins = new Map<string, PluginRead>();
	const elsewhere = new Map<string, PluginElsewhere>();
	const lists = [...manifestDirs(root, "").map((dir) => `${dir}/marketplace.json`), ".agents/plugins/marketplace.json", "marketplace.json"];
	for (const place of lists) {
		const listed = jsonAt(root, place);
		if (!isFields(listed) || !Array.isArray(listed.plugins)) continue;
		const base = isFields(listed.metadata) && typeof listed.metadata.pluginRoot === "string" ? within("", listed.metadata.pluginRoot) ?? "" : "";
		for (const entry of listed.plugins.filter(isFields).slice(0, MOST.plugins)) {
			const { source, ...about } = entry;
			const name = line(entry.name, 64);
			if (!name || plugins.has(name) || elsewhere.has(name)) continue;
			const written = typeof source === "string" ? source : isFields(source) ? (typeof source.url === "string" && source.url.startsWith(".") ? source.url : source.source === "local" ? source.path : null) : null;
			const at = written === null ? null : within(typeof written === "string" && !written.startsWith(".") ? base : "", written);
			if (at !== null && isDir(path.join(root, at))) {
				const plugin = readPlugin(root, at, about);
				// By the list's name: two of its entries can share a folder.
				if (plugin && holdsSomething(plugin)) plugins.set(name, { ...plugin, name });
				continue;
			}
			const address = addressOf(source);
			if (address) elsewhere.set(name, { name, title: line(entry.displayName, MOST.title) ?? name, description: line(entry.description, MOST.line), address });
		}
		if (plugins.size + elsewhere.size > 0) break;
	}
	if (plugins.size === 0) {
		const top = readPlugin(root, "");
		if (top && holdsSomething(top)) plugins.set(top.name, top);
	}
	if (plugins.size === 0 && elsewhere.size === 0) {
		const manifests = walkFiles(root).filter((file) => /(?:^|\/)(?:\.[a-z]+-plugin\/)?plugin\.json$/.test(file) && file.split("/").length <= 6).map((file) => path.posix.dirname(file)).map((dir) => (MANIFEST_DIR.test(path.posix.basename(dir)) ? path.posix.dirname(dir) : dir)).map((dir) => (dir === "." ? "" : dir));
		for (const at of [...new Set(manifests)].sort().slice(0, MOST.plugins)) {
			const plugin = readPlugin(root, at);
			if (plugin && holdsSomething(plugin) && !plugins.has(plugin.name)) plugins.set(plugin.name, plugin);
		}
	}
	return { plugins: [...plugins.values()], elsewhere: [...elsewhere.values()] };
}

/** A zip's plugins; one of several skills without a manifest is a plugin by the zip's name. Null when it is a single skill, which has its own way in. */
export function findPluginsInUpload(root: string, fileName: string): PluginsFound | null {
	const found = findPlugins(root);
	if (found.plugins.length > 0) return found;
	const skills = offeredRepoSkills(scanRepoSkills(root, fileName));
	if (skills.length < 2) return null;
	const title = path.basename(fileName).replace(/\.(?:zip|skill|plugin)$/i, "").trim() || "Skills";
	return { plugins: [{ path: "", name: title.slice(0, 64), title, version: null, description: null, author: null, website: null, parts: skills.map((skill) => ({ kind: "skill", path: skill.path })), connectors: [], leftOut: { helpers: 0, startsByItself: false, connectors: [], other: false } }], elsewhere: [] };
}

/** A command as the skill it becomes: its name, what it is for, and its text. */
export function readCommand(root: string, file: string): { name: string; description: string; body: string } | null {
	const text = readRegularFileWithin(root, path.join(root, file));
	if (text === null) return null;
	const { fm, body } = parseSkillFrontmatter(text);
	const first = body.split("\n").map((one) => one.replace(/^#+\s*/, "").trim()).find((one) => one !== "") ?? "";
	return body.trim() ? { name: path.posix.basename(file, path.posix.extname(file)), description: ((fm.description || "").trim() || first).replace(/\s+/g, " ").slice(0, 1024), body: body.trim() } : null;
}
