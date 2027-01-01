/**
 * Adds a plugin: its skills and commands become skills of the person's own library and its connectors ordinary
 * connectors, so rooms, switches, edits and updates treat them as any other. What says they came together is a record,
 * `~/.exxperts/app/plugins/<id>/plugin.json`, by which an update finds them again and a removal takes them along. The
 * plugin's own files stay there too when a connector of it runs one of them.
 *
 * Nothing of a plugin starts by being added: a connector's program starts when a room uses it, a skill's script when a
 * room with Commands runs it, each asking as it always does.
 */
import { randomBytes, randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { filledPackage } from "../connector-file.js";
import { CONNECTOR_REQUEST_LINES, connectorShownName } from "../connector-form.js";
import { type ConnectorSetup, missingField, type SetupField } from "../connector-setup.js";
import { addConnectorEntry, McpAdminError, ownConnectorEntries, removeMcpServer, replaceConnectorEntry, validateAddInput } from "../mcp-admin.js";
import { keptFileMode, scanInvisibleUnicode, SkillTooBigError, skillOverLimit } from "../skills-import.js";
import { buildUserSkillMarkdown, getUserSkillFile, keptSkillId } from "../skills-library.js";
import { detectLicense, fileModeAndHead, type RepoOrigin, readRepoCandidate, skillIdFor, vendorRepoSkill, walkFiles } from "../skills-repo-fetch.js";
import { agentSkillsDir, installedSkillFilesSha256, readSkillFileText, readSkillIdentity, readSkillProvenance, removeManagedSkillDir, replaceSkillDir, reserveSkillIdentity, sha256, type SkillProvenance, type SkillRepository, writeSkillProvenance } from "../skills-store.js";
import { readLibrary } from "../skills-executable.js";
import { changeKept, forgetSkillVersions, hasUnsaved, holdsTheirWords } from "../skill-versions.js";
import { PackageError, packagesDir } from "../unpacked-package.js";
import { PLUGIN_DATA, PLUGIN_ROOT, type PluginConnector, type PluginPart, type PluginRead, readCommand } from "./plugin-read.js";

/** Where a plugin was read from: a repository's checkout or an unpacked file. */
export interface PluginSource { dir: string; source: string; origin?: RepoOrigin }

interface AddedSkill {
	name: string;
	identity: string;
	/** Its files as they were added, so a change the person made since shows. */
	files: string | null;
	/** Where in its repository it is from, when it is that one's own copy, else null: another skill put in its place has another. Absent in a record from before this was kept. */
	from?: SkillPlace | null;
	/** When it was added, as its own record says it: a skill put in its place says another time, though its files may be the same. */
	at?: string;
	/** The person had changed it when a newer version took its place, so their words are among its earlier versions. */
	wrote?: true;
}
type SkillPlace = Pick<SkillRepository, "address" | "ref" | "path">;
interface AddedConnector {
	name: string;
	key: string;
	/** What it was added from, without a word of the person's: by it a newer version finds again what they filled in. */
	setup: ConnectorSetup;
	/** The folder of the plugin's files it runs from; none when it runs none of them. */
	files?: string;
}
export interface PluginRecord {
	id: string;
	/** By this an added plugin is known again: where it came from and its name there. */
	from: string;
	name: string;
	title: string;
	version: string | null;
	description: string | null;
	author: string | null;
	website: string | null;
	/** The repository's address, to look for a newer version; absent for one from a file. */
	repository?: string;
	addedAt: string;
	skills: AddedSkill[];
	connectors: AddedConnector[];
}

export const PLUGIN_LINES = {
	nothing: "Choose at least one skill or connector.",
	gone: "This plugin isn't there anymore.",
	needs: (field: string) => `Fill in "${field}" first.`,
	changedMeanwhile: "Changed somewhere else meanwhile, so it stays as it is. Open the plugin again to see it.",
	left: "Some of this plugin couldn't be removed. Try again.",
} as const;

// --- What is added already ----------------------------------------------------------------------------

const RECORD = "plugin.json";
/** Each version's files have a folder of their own, so a connector the person leaves as it is goes on with its own. */
const FILES = /^files-[0-9a-f]{8}$/;
/** In a connector's entry, the plugin that brought it: one the person added under the same name is never taken for it. */
const PLUGIN_KEY = "exxpertsPlugin";
const pluginDir = (id: string): string => path.join(packagesDir("plugins"), id);
const isId = (id: string): boolean => /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id);

export function addedPlugins(): PluginRecord[] {
	let names: string[] = [];
	try {
		names = fs.readdirSync(packagesDir("plugins")).filter(isId);
	} catch {
		return [];
	}
	return names.flatMap((id) => {
		try {
			const record = JSON.parse(fs.readFileSync(path.join(pluginDir(id), RECORD), "utf-8")) as PluginRecord;
			return Array.isArray(record.skills) && Array.isArray(record.connectors) ? [{ ...record, id }] : [];
		} catch {
			return [];
		}
	}).sort((a, b) => a.title.localeCompare(b.title));
}

function writeRecord(record: PluginRecord): void {
	const dir = pluginDir(record.id);
	fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
	const temp = path.join(dir, `.${RECORD}.${randomUUID()}.tmp`);
	fs.writeFileSync(temp, `${JSON.stringify(record, null, 2)}\n`, { mode: 0o600, flag: "wx" });
	fs.renameSync(temp, path.join(dir, RECORD));
}

const fromOf = (source: PluginSource, plugin: PluginRead): string => `${source.origin?.address ?? source.source} ${plugin.name}`;
/** Its record, when this plugin was added before. */
export const addedBefore = (source: PluginSource, plugin: PluginRead): PluginRecord | null => addedPlugins().find((one) => one.from === fromOf(source, plugin)) ?? null;

/** Whether the library's skill of that name is the one this plugin brought. */
function ownSkill(record: PluginRecord | null, id: string): AddedSkill | null {
	const mine = record?.skills.find((one) => one.name === id);
	return mine && readSkillIdentity(path.join(agentSkillsDir(), id)) === mine.identity ? mine : null;
}
type Entries = Record<string, unknown>;
type Entry = Partial<Record<"url" | "command" | "cwd" | typeof PLUGIN_KEY, unknown>> & { args?: unknown[]; env?: Record<string, unknown> };
/** The connector this plugin brought, when it is still the one of that name. */
function ownConnector(id: string, name: string, entries: Entries): Entry | null {
	const entry = Object.hasOwn(entries, name) ? entries[name] as Entry | null : null;
	return entry?.[PLUGIN_KEY] === id ? entry : null;
}

/** Whether the skill there now is still the copy from the plugin's place in its repository, and nobody wrote in it. */
function stillItsCopy(record: Pick<PluginRecord, "repository">, mine: AddedSkill, files: string, now: SkillRepository | undefined): boolean {
	return now !== undefined && files === now.filesSha256 && atItsPlace(record, mine, now);
}
function atItsPlace(record: Pick<PluginRecord, "repository">, mine: AddedSkill, now: SkillRepository): boolean {
	if (mine.from === null) return false;
	if (mine.from === undefined) return now.address === record.repository?.replace(/#[^#]*$/, "");
	return now.address === mine.from.address && (now.ref ?? null) === (mine.from.ref ?? null) && now.path === mine.from.path;
}

/** Whether the person has changed it since, or put another in its place, which keeps its rooms and so its identity. One that can't be compared counts as changed: nothing of theirs is lost by that. */
function changedSince(record: Pick<PluginRecord, "repository">, mine: AddedSkill): boolean {
	const dir = path.join(agentSkillsDir(), mine.name), files = installedSkillFilesSha256(dir);
	// What they wrote in it and haven't saved yet is theirs too.
	if (hasUnsaved(mine.name)) return true;
	// Its repository's own copy can have come up to date by itself, on the skill's page: that is no change of theirs.
	const now = readSkillProvenance(dir);
	if (files === null || files !== mine.files) return files === null || !stillItsCopy(record, mine, files, now?.repository);
	// The same files, but another skill put in its place: from elsewhere, or a file of the person's.
	return now?.repository ? !atItsPlace(record, mine, now.repository) : mine.at !== undefined && now?.importedAt !== mine.at;
}
/** What stays when the plugin goes: a skill that is the person's now, and one whose earlier versions hold words of theirs, which would go with it. */
const staysTheirs = (record: Pick<PluginRecord, "repository">, mine: AddedSkill): boolean => mine.wrote === true || changedSince(record, mine) || holdsTheirWords(mine.name);
/** What a look saw of a skill that is there already: adding goes ahead only over that very one. */
const seenAs = (id: string, state: "kept" | "changed"): string => `${state} ${installedSkillFilesSha256(path.join(agentSkillsDir(), id))}`;

// --- The look before adding ---------------------------------------------------------------------------

export interface ReviewedSkill {
	path: string;
	kind: PluginPart["kind"];
	id: string;
	name: string;
	description: string;
	body: string;
	byHand: boolean;
	files: number;
	scripts: boolean;
	/** Characters in its text that don't show. */
	hidden: number;
	/** `new`; `kept`, one this plugin brought before; `changed`, such a one the person has changed since; `taken`, its name is another skill's; `unfit`, it can't be added. */
	state: "new" | "kept" | "changed" | "taken" | "unfit";
	/** Why it is unfit. */
	line?: string;
	/** For one that is there already, which it was at this look: sent back with the choice. */
	seen?: string;
}
export interface ReviewedConnector {
	key: string;
	setup: ConnectorSetup;
	/** The name of a connector the person has at this address already, or that this plugin brought before. */
	have: string | null;
	/** Set for one this plugin brought before. `program`: adding it again brings its program up to date; `changed`: what it is started with differs from the version they have. `address`: it stays, and this version's is at another address. */
	brought?: { kind: "program"; changed: boolean } | { kind: "address"; changed: boolean };
}
export type PluginReview = Omit<PluginRead, "parts" | "connectors"> & { source: string; skills: ReviewedSkill[]; connectors: ReviewedConnector[]; /** The version that is added now. */ added: { version: string | null } | null };

function reviewedSkill(source: PluginSource, part: PluginPart, record: PluginRecord | null, names: Set<string>, holds: (id: string) => boolean): ReviewedSkill | null {
	const facts = part.kind === "skill" ? skillFacts(source, part.path) : commandFacts(source, part.path);
	if (!facts) return null;
	const id = keptSkillId(facts.id);
	const mine = ownSkill(record, id);
	const state = facts.line ? "unfit" : names.has(id) ? "taken" : mine ? (changedSince(record!, mine) ? "changed" : "kept") : holds(id) ? "taken" : "new";
	names.add(id);
	return { path: part.path, kind: part.kind, ...facts, id, hidden: scanInvisibleUnicode(`${facts.body}\n${facts.description}`).count, state, ...(state === "kept" || state === "changed" ? { seen: seenAs(id, state) } : {}) };
}

type Facts = Pick<ReviewedSkill, "id" | "name" | "description" | "body" | "byHand" | "files" | "scripts" | "line">;
function skillFacts(source: PluginSource, at: string): Facts | null {
	try {
		const read = readRepoCandidate(source.dir, at, source.source);
		return read && { id: read.id, name: read.name, description: read.description, body: read.body, byHand: read.disableModelInvocation, files: read.files.length, scripts: read.files.some((file) => file.kind === "scripts") };
	} catch (error) {
		if (!(error instanceof SkillTooBigError)) throw error;
		const name = path.posix.basename(at);
		return { id: skillIdFor(name), name, description: "", body: "", byHand: false, files: 0, scripts: false, line: error.message };
	}
}
/** A command only ever starts when the person picks it, so it is a skill marked for that. */
function commandFacts(source: PluginSource, file: string): Facts | null {
	const read = readCommand(source.dir, file);
	return read && { id: skillIdFor(read.name), name: read.name, description: read.description, body: read.body, byHand: true, files: 1, scripts: false };
}

const trimmedAddress = (url: unknown): string => (typeof url === "string" ? url.replace(/\/+$/, "").toLowerCase() : "");
const shownName = (name: string, entry: unknown): string => connectorShownName(name, (entry as { displayName?: string } | undefined)?.displayName);

export async function reviewPlugin(source: PluginSource, plugin: PluginRead): Promise<PluginReview> {
	const record = addedBefore(source, plugin);
	const names = new Set<string>();
	// The library is read once for all of them.
	const library = readLibrary();
	const entries = await ownConnectorEntries();
	const { parts, connectors, ...about } = plugin;
	return {
		...about,
		source: source.source,
		added: record && { version: record.version },
		skills: parts.map((part) => reviewedSkill(source, part, record, names, (id) => library(id) !== null)).filter((one) => one !== null),
		connectors: connectors.map(({ key, setup }) => {
			const mine = record?.connectors.find((one) => one.key === key && ownConnector(record.id, one.name, entries));
			const same = mine?.name ?? Object.keys(entries).find((name) => setup.url !== undefined && trimmedAddress((entries[name] as { url?: unknown })?.url) === trimmedAddress(setup.url));
			const have = same === undefined ? null : shownName(same, entries[same]);
			const entry = mine && ownConnector(record!.id, mine.name, entries);
			if (!mine || !entry) return { key, setup, have };
			if (setup.url) return { key, setup, have, brought: { kind: "address", changed: trimmedAddress(entry.url) !== trimmedAddress(setup.url) } };
			const kept = keptValues(record!.id, setup, mine, entry);
			return { key, setup: { ...setup, fields: setup.fields.map((field): SetupField => (field.find in kept ? { ...field, kept: true } : field)) }, have, brought: { kind: "program", changed: JSON.stringify(started(setup)) !== JSON.stringify(started(mine.setup)) } };
		}),
	};
}

// --- Its skills ---------------------------------------------------------------------------------------

/** What a skill may bring along from the plugin around it. */
const ALONG = { files: 500, bytes: 20 * 1024 * 1024 } as const;
const ROOT_PATH = /\$(?:\{(?:[A-Z0-9]+_)*PLUGIN_ROOT\}|(?:[A-Z0-9]+_)*PLUGIN_ROOT\b)((?:\/[\w.@+-]+)*)\/?/g;
const PATH_UP = /(?<![\w./-])(?:\.\.\/)+[\w@+-][\w.@+/-]*/g;

/**
 * A skill of a plugin may name files beside it in the plugin: `${…PLUGIN_ROOT}/scripts/run.py`, or `../../shared/rules.md`.
 * A room opens a skill's own folder only, so what it names comes into it, under `plugin/`, and its text says the new
 * place. Whether anything was changed, which makes it no longer the repository's own copy.
 */
function bringAlong(source: PluginSource, plugin: PluginRead, part: PluginPart, dir: string): boolean {
	const root = path.join(source.dir, plugin.path);
	// A command is a file alone: nothing beside it comes by itself.
	const folder = part.kind === "skill" ? path.join(source.dir, part.path) : path.join(source.dir, `${part.path}.skill`);
	const base = part.kind === "skill" ? folder : path.dirname(folder);
	const wanted = new Map<string, string>();
	/** Its place in the skill's folder; null when it is no file of the plugin. */
	const placeOf = (target: string): string | null => {
		const inSkill = path.relative(folder, target).split(path.sep).join("/");
		if (inSkill === "") return ".";
		if (!inSkill.startsWith("../") && inSkill !== "..") return fs.existsSync(target) ? inSkill : null;
		const inPlugin = path.relative(root, target).split(path.sep).join("/");
		if (inPlugin === "" || inPlugin.startsWith("..") || !fs.existsSync(target)) return null;
		// The whole folder at the plugin's top: a script needs what lies beside it. Of the skills only the one that is named.
		const parts = inPlugin.split("/");
		const whole = parts.slice(0, parts[0] === "skills" ? 2 : 1).join("/");
		wanted.set(whole, path.join(root, whole));
		return `plugin/${inPlugin}`;
	};
	const written = new Map<string, string>();
	for (const file of walkFiles(dir).filter((one) => one.toLowerCase().endsWith(".md"))) {
		const text = fs.readFileSync(path.join(dir, file), "utf-8");
		const from = path.join(base, path.dirname(file));
		const now = text
			.replace(ROOT_PATH, (whole, rest: string) => { const place = rest ? placeOf(path.join(root, rest)) : null; return place === null ? whole : place; })
			.replace(PATH_UP, (whole) => { const bare = whole.replace(/[.:/]+$/, ""); const target = path.resolve(from, bare); const outside = path.relative(folder, target).startsWith(".."); const place = outside ? placeOf(target) : null; return place === null ? whole : `${place}${whole.slice(bare.length)}`; });
		if (now !== text) written.set(file, now);
	}
	if (written.size === 0) return false;
	const copies = [...wanted].flatMap(([place, from]) => (fs.statSync(from).isDirectory() ? walkFiles(from).map((file) => [path.join(place, file), path.join(from, file)] as const) : [[place, from] as const])).filter(([, from]) => fs.lstatSync(from).isFile());
	// Too much to bring: the text stays as it was written, and the assistant says when it can't find a file.
	if (copies.length > ALONG.files || copies.reduce((bytes, [, from]) => bytes + fs.lstatSync(from).size, 0) > ALONG.bytes) return false;
	for (const [place, from] of copies) {
		const to = path.join(dir, "plugin", place);
		fs.mkdirSync(path.dirname(to), { recursive: true, mode: 0o700 });
		fs.copyFileSync(from, to);
		const seen = fileModeAndHead(from);
		fs.chmodSync(to, seen ? keptFileMode(place.split(path.sep).join("/"), seen.mode, seen.head) : 0o600);
	}
	for (const [file, text] of written) fs.writeFileSync(path.join(dir, file), text, { mode: 0o600 });
	return true;
}

function filesOf(dir: string): { files: number; bytes: number } {
	const files = walkFiles(dir);
	return { files: files.length, bytes: files.reduce((bytes, file) => bytes + fs.lstatSync(path.join(dir, file)).size, 0) };
}

function addedAs(name: string, identity: string, wrote: boolean): AddedSkill {
	const dir = path.join(agentSkillsDir(), name), record = readSkillProvenance(dir), from = record?.repository;
	return { name, identity, files: installedSkillFilesSha256(dir), from: from ? { address: from.address, ...(from.ref ? { ref: from.ref } : {}), path: from.path } : null, ...(record ? { at: record.importedAt } : {}), ...(wrote ? { wrote: true as const } : {}) };
}

function addSkill(source: PluginSource, plugin: PluginRead, part: PluginPart, one: ReviewedSkill, wrote: boolean): AddedSkill {
	const target = path.join(agentSkillsDir(), one.id);
	const fill = (dir: string, identity: string): void => {
		let license: string | null, changed: boolean;
		if (part.kind === "skill") {
			license = vendorRepoSkill(source.dir, part.path, dir).license;
			changed = bringAlong(source, plugin, part, dir);
		} else {
			fs.writeFileSync(path.join(dir, "SKILL.md"), buildUserSkillMarkdown({ id: one.id, displayName: one.name, description: one.description || one.name, instructions: one.body, disableModelInvocation: true }), { mode: 0o600, flag: "wx" });
			bringAlong(source, plugin, part, dir);
			license = detectLicense(path.join(source.dir, plugin.path), source.dir);
			changed = true;
		}
		const { files, bytes } = filesOf(dir);
		const refusal = skillOverLimit(files, bytes);
		if (refusal) throw new SkillTooBigError(refusal);
		const filesSha256 = installedSkillFilesSha256(dir);
		const provenance: SkillProvenance = {
			source: source.origin ? source.source : "upload", importedAt: new Date().toISOString(), license, sha256: sha256(readSkillFileText(dir, "SKILL.md")), identity,
			// Only a skill that is the repository's own copy can be updated by itself; the others come with the plugin's next version.
			...(source.origin && filesSha256 && !changed ? { repository: { address: source.origin.address, ...(source.origin.ref ? { ref: source.origin.ref } : {}), refKind: source.origin.refKind, path: part.path, commit: source.origin.commit, filesSha256 } } : {}),
		};
		writeSkillProvenance(dir, provenance);
	};
	if (one.state === "kept" || one.state === "changed") {
		// The rooms that have it on keep it on, by its identity.
		const identity = readSkillIdentity(target);
		if (identity === null || identity === "unreadable") throw new PackageError(`"${one.name}" can't be replaced: its record can't be read.`, 409);
		changeKept(one.id, "update", { files: true }, () => replaceSkillDir(one.id, (dir) => fill(dir, identity)));
		return addedAs(one.id, identity, wrote || one.state === "changed");
	}
	const before = fs.existsSync(target);
	try {
		const identity = reserveSkillIdentity(target);
		fill(target, identity);
		return addedAs(one.id, identity, false);
	} catch (error) {
		if (!before) fs.rmSync(target, { recursive: true, force: true });
		throw error;
	}
}

// --- Its connectors -----------------------------------------------------------------------------------

const started = ({ command, args, env, cwd }: Omit<ConnectorSetup, "name" | "fields">) => ({ command, args, env, cwd });
/** A text of a connector's with the plugin's own places as they are on this computer. */
const placedIn = (id: string, folder: string | undefined) => {
	const files = path.join(pluginDir(id), folder ?? "files"), data = path.join(pluginDir(id), "data");
	return { files, placed: (text: string): string => text.replace(PLUGIN_ROOT, () => files).replace(PLUGIN_DATA, () => data) };
};

/**
 * What the person filled in for the version they have, by the gaps of the new one: read from the connector itself, which
 * keeps it, at the place where the version they have had that gap. A gap that can't be found again is asked for.
 */
function keptValues(id: string, setup: ConnectorSetup, mine: AddedConnector, entry: Entry): Record<string, string> {
	const { placed } = placedIn(id, mine.files);
	const before = mine.setup, args = before.args ?? [], now = (entry.args ?? []).map(String), more = now.length - args.length;
	// One argument that was nothing but an optional gap may be missing; the others are found by counting past it.
	const loose = args.flatMap((arg, at) => (before.fields.some((field) => field.optional && field.find === arg) ? [at] : []));
	const places: Array<[string, unknown]> = Object.entries(before.env ?? {}).map(([name, text]) => [text, entry.env?.[name] ?? ""]);
	if (more === 0) args.forEach((arg, at) => places.push([arg, now[at]]));
	else if (more === -1 && loose.length === 1) args.forEach((arg, at) => places.push([arg, at === loose[0] ? "" : now[at < loose[0]! ? at : at - 1]]));
	const kept: Record<string, string> = {};
	for (const { find } of setup.fields) for (const [text, value] of places) {
		const around = text.split(find).map(placed);
		// Beside another gap nobody can say where the one ends and the other begins.
		if (typeof value !== "string" || around.length !== 2 || before.fields.some((field) => around.some((one) => one.includes(field.find)))) continue;
		const [start, end] = around as [string, string];
		if (value === "" || (value.startsWith(start) && value.endsWith(end) && value.length >= start.length + end.length)) { kept[find] = value === "" ? "" : value.slice(start.length, value.length - end.length); break; }
	}
	return kept;
}

/** The entry a connector is added with: the plugin's own places first, then what the person filled in. `folder`: its files, of this version. */
export function pluginConnectorEntry({ setup }: PluginConnector, values: Readonly<Record<string, string>>, id: string, name: string, folder?: string): object {
	const { files, placed } = placedIn(id, folder);
	const relative = (text: string): string => (/^\.\.?(?:\/|$)/.test(text) ? path.join(files, text) : text);
	const all = (record: Record<string, string> | undefined) => record && Object.fromEntries(Object.entries(record).map(([key, value]) => [key, placed(value)]));
	const placedSetup: ConnectorSetup = { ...setup, ...(setup.command ? { command: relative(placed(setup.command)) } : {}), ...(setup.args ? { args: setup.args.map(placed) } : {}), ...(setup.env ? { env: all(setup.env)! } : {}), ...(setup.cwd ? { cwd: relative(placed(setup.cwd)) } : {}) };
	const { url, headers, oauth, command, args, env, cwd } = filledPackage(placedSetup, values);
	const { entry: checked } = validateAddInput(url ? { name, url, headers, oauth } : { name, command, args, env });
	const entry = { ...checked, [PLUGIN_KEY]: id };
	return url ? entry : { ...entry, ...(cwd ? { cwd } : {}) };
}

/** The plugin's files, whole, where the connectors of this version run from: the name of their folder. */
function keepFiles(source: PluginSource, plugin: PluginRead, id: string): string {
	const folder = `files-${randomBytes(4).toString("hex")}`, next = path.join(pluginDir(id), folder);
	const from = path.join(source.dir, plugin.path);
	fs.mkdirSync(next, { recursive: true, mode: 0o700 });
	fs.mkdirSync(path.join(pluginDir(id), "data"), { recursive: true, mode: 0o700 });
	for (const file of walkFiles(from, true)) {
		const at = path.join(from, file);
		if (!fs.lstatSync(at).isFile()) continue;
		fs.mkdirSync(path.dirname(path.join(next, file)), { recursive: true, mode: 0o700 });
		fs.copyFileSync(at, path.join(next, file));
		if (fs.lstatSync(at).mode & 0o111) fs.chmodSync(path.join(next, file), 0o700);
	}
	return folder;
}

/** The files no connector runs from any more, by the record and by what the connectors say themselves. One that can't go yet goes the next time. */
async function clearFiles({ id, connectors }: PluginRecord): Promise<void> {
	const inUse = JSON.stringify(await ownConnectorEntries());
	for (const name of fs.readdirSync(pluginDir(id))) {
		if (!FILES.test(name) || connectors.some(({ files }) => files === name) || inUse.includes(name)) continue;
		try {
			fs.rmSync(path.join(pluginDir(id), name), { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
		} catch (error) {
			console.warn(`plugin: files of an earlier version stay for now: ${(error as Error).message}`);
		}
	}
}

// --- Added, removed -----------------------------------------------------------------------------------

export interface PluginChoice { skills: readonly string[]; /** Each skill's `seen`, by its path, as the page had it. */ seen?: Readonly<Record<string, string>>; connectors: ReadonlyArray<{ key: string; name: string; values: Readonly<Record<string, string>> }> }
export interface PluginAdded { plugin: PluginRecord; skills: string[]; connectors: Array<{ name: string; typed: string }>; /** What couldn't be added, and why, in a line each. */ failed: string[] }

const said = (name: string, error: unknown): string => {
	if (error instanceof PackageError || error instanceof McpAdminError || error instanceof SkillTooBigError) return `${name}: ${error.message}`;
	console.warn(`plugin: adding ${name} failed: ${(error as Error).message}`);
	return `${name}: ${CONNECTOR_REQUEST_LINES.saveFailed}`;
};

export async function addPlugin(source: PluginSource, plugin: PluginRead, choice: PluginChoice): Promise<PluginAdded> {
	const review = await reviewPlugin(source, plugin);
	const before = addedBefore(source, plugin);
	const skills = review.skills.filter((one) => choice.skills.includes(one.path) && one.state !== "taken" && one.state !== "unfit");
	const entries = await ownConnectorEntries();
	const connectors = choice.connectors.flatMap((wanted): Array<{ one: PluginConnector; name: string; values: Readonly<Record<string, string>>; /** The one they have, whose program this version's takes the place of. */ update: { name: string; entry: Entry } | null }> => {
		const one = plugin.connectors.find(({ key }) => key === wanted.key), seen = review.connectors.find(({ key }) => key === wanted.key);
		if (!one || !seen) return [];
		if (seen.have === null) return [{ one, name: wanted.name.trim() || one.setup.name, values: wanted.values, update: null }];
		// One they have changes only where they left it switched on, as a skill does.
		const mine = seen.brought?.kind === "program" ? before?.connectors.find(({ key }) => key === one.key) : undefined;
		const entry = mine && ownConnector(before!.id, mine.name, entries);
		return mine && entry ? [{ one, name: seen.have, values: { ...keptValues(before!.id, one.setup, mine, entry), ...wanted.values }, update: { name: mine.name, entry } }] : [];
	});
	if (skills.length + connectors.length === 0) throw new PackageError(PLUGIN_LINES.nothing);
	for (const { one, values } of connectors) {
		const missing = missingField(one.setup, values);
		if (missing) throw new PackageError(PLUGIN_LINES.needs(missing.label));
	}
	const slug = plugin.name.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40).replace(/-+$/, "") || "plugin";
	const id = before?.id ?? `${slug}-${randomBytes(4).toString("hex")}`;
	const record: PluginRecord = {
		id, from: fromOf(source, plugin), name: plugin.name, title: plugin.title, version: plugin.version, description: plugin.description, author: plugin.author, website: plugin.website,
		...(source.origin ? { repository: `${source.origin.address}${source.origin.ref ? `#${source.origin.ref}` : ""}` } : {}),
		addedAt: new Date().toISOString(), skills: [...(before?.skills ?? [])], connectors: [...(before?.connectors ?? [])],
	};
	const added: PluginAdded = { plugin: record, skills: [], connectors: [], failed: [] };
	let files: string | undefined;
	if (connectors.some(({ one }) => one.needsFiles)) {
		try {
			files = keepFiles(source, plugin, id);
		} catch (error) {
			// Nothing is added yet, so nothing stays.
			if (before) await clearFiles(before);
			else fs.rmSync(pluginDir(id), { recursive: true, force: true });
			throw error;
		}
	}
	// After each part, so what a stop midway leaves behind is still known as this plugin's. A part is in all the same where that fails: the end notes it again.
	const note = () => { try { writeRecord(record); } catch { /* the end says so */ } };
	for (const one of skills) {
		try {
			// Written in or replaced in another window since the page showed it: that is not what they said yes to.
			if (one.seen !== undefined && (choice.seen?.[one.path] ?? one.seen) !== one.seen) throw new PackageError(PLUGIN_LINES.changedMeanwhile, 409);
			const kept = addSkill(source, plugin, { kind: one.kind, path: one.path }, one, before?.skills.some(({ name, wrote }) => name === one.id && wrote) === true);
			record.skills = [...record.skills.filter(({ name }) => name !== kept.name), kept];
			note();
			added.skills.push(kept.name);
		} catch (error) {
			added.failed.push(said(one.name, error));
		}
	}
	for (const { one, name, values, update } of connectors) {
		try {
			const from = one.needsFiles ? files : undefined;
			const entry = pluginConnectorEntry(one, values, id, name, from);
			// Its rooms, its name and whatever else was set for it stay; what it is started with is this version's.
			const { command: _, args: __, env: ___, cwd: ____, ...rest } = update?.entry ?? {};
			if (update) await replaceConnectorEntry(update.name, { ...rest, ...entry });
			const made = update?.name ?? (await addConnectorEntry(name, entry)).name;
			record.connectors = [...record.connectors.filter(({ key }) => key !== one.key), { name: made, key: one.key, setup: one.setup, ...(from ? { files: from } : {}) }];
			note();
			added.connectors.push({ name: made, typed: name });
		} catch (error) {
			added.failed.push(said(name, error));
		}
	}
	if (before && added.skills.length + added.connectors.length === 0) {
		// Nothing of this version came in, so the page goes on naming the one they have.
		added.plugin = before;
		await clearFiles(before);
	} else if (record.skills.length + record.connectors.length > 0) {
		writeRecord(record);
		await clearFiles(record);
	} else fs.rmSync(pluginDir(id), { recursive: true, force: true });
	return added;
}

/**
 * Takes the plugin's skills and connectors out of every room and the app. A skill the person has changed stays, as one of
 * their own, on in the rooms it was on in: their work is never deleted along, nor what only an earlier version of it holds. So does one of the same name they added since, a skill or a connector.
 */
export async function removePlugin(id: string): Promise<{ removed: string; kept: string[] }> {
	const record = addedPlugins().find((one) => one.id === id);
	if (!record) throw new PackageError(PLUGIN_LINES.gone, 404);
	const entries = await ownConnectorEntries();
	for (const one of [...record.connectors]) {
		if (ownConnector(id, one.name, entries)) await removeMcpServer(one.name);
		record.connectors = record.connectors.filter((other) => other !== one);
		writeRecord(record);
	}
	let left = false;
	const kept: string[] = [];
	for (const { name } of record.skills) {
		const mine = ownSkill(record, name);
		if (!mine || !getUserSkillFile(name)) continue;
		if (staysTheirs(record, mine)) {
			kept.push(name);
			continue;
		}
		if (removeManagedSkillDir(path.join(agentSkillsDir(), name))) forgetSkillVersions(name);
		else left = true;
	}
	if (left) throw new PackageError(PLUGIN_LINES.left, 500);
	fs.rmSync(pluginDir(id), { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
	return { removed: id, kept };
}

/** What the page lists: each plugin with the skills and connectors of it that are still there, and which skills stay when it is removed (`staysTheirs`). */
export async function listedPlugins(): Promise<Array<Omit<PluginRecord, "from" | "skills" | "connectors"> & { skills: string[]; changed: string[]; connectors: Array<{ name: string; shown: string }> }>> {
	const entries = await ownConnectorEntries();
	return addedPlugins().map(({ from: _, ...record }) => {
		const skills = record.skills.filter(({ name }) => ownSkill(record as PluginRecord, name));
		return {
			...record,
			skills: skills.map(({ name }) => name),
			changed: skills.filter((one) => staysTheirs(record, one)).map(({ name }) => name),
			connectors: record.connectors.filter(({ name }) => ownConnector(record.id, name, entries)).map(({ name }) => ({ name, shown: shownName(name, entries[name]) })),
		};
	});
}
