import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { writeFileAtomic } from "@exxeta/exxperts-runtime";
import { productAppStatePath } from "../../../pi-package/product-state-paths.js";
import type { SkillVersion } from "./skill-edit-shapes.js";
import { keptFileMode } from "./skills-import.js";
import { fileModeAndHead } from "./skills-repo-fetch.js";
import { agentSkillsDir, isSkillId, listSkillFiles, readSkillFileText, readSkillIdentity, readSkillProvenance, replaceSkillDir, sha256, type SkillProvenance, skillFilesSha256, writeSkillFileText, writeSkillProvenance } from "./skills-store.js";

/**
 * The earlier versions of the person's own skills, and what they wrote in one without saving it yet. A version is kept
 * whenever a skill changes in the app: by the person, by an update, by a Replace. They lie in the app's own data, which
 * no room opens, beside the skills and never among a skill's files; they go when the skill is deleted.
 *
 * A version is its SKILL.md and the hash of its other files (`rest`). Those files themselves are kept only when a
 * change is about to take them away, once for all the versions that had the same ones.
 */

const VERSIONS_PER_SKILL = 20;
/** Other files past this are not kept: such a skill goes back with its words alone. */
const REST_MAX_BYTES = 50 * 1024 * 1024;
const SKILL_MAX_BYTES = 200 * 1024 * 1024;

interface RestFile { path: string; sha: string; bytes: number; runs?: true }
interface Kept extends SkillVersion {
	manifest: string;
	rest: string;
	/** Its import record then, for a way back past an update: which files its repository gave it. */
	record?: Omit<SkillProvenance, "identity" | "autoUpdate">;
}
interface Index { schemaVersion: 1; identity: string | null; versions: Kept[]; rests: Record<string, RestFile[]> }

const placeOf = (id: string): string => productAppStatePath("skill-versions", id);
const bytesOf = (id: string, sha: string): string => path.join(placeOf(id), "bytes", sha);
const skillDir = (id: string): string => path.join(agentSkillsDir(), id);
const shaOf = (bytes: Buffer): string => crypto.createHash("sha256").update(bytes).digest("hex");

/** A skill deleted and added again under its name is another one: nothing kept of the first belongs to it. */
function identityOf(id: string): string | null {
	const identity = readSkillIdentity(skillDir(id));
	if (identity === "unreadable") throw new Error(`the import record of ${id} can't be read`);
	return identity;
}

/** The text of one of the app's own files, null where there is none. One that is there and can't be read now is no empty one: a save after it would clear away what it names. */
function textOf(file: string): string | null {
	try {
		return fs.readFileSync(file, "utf-8");
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
		throw error;
	}
}

/** A list of versions that is damaged lies aside under this name and the time, and as long as it does no version's bytes are cleared away. */
const DAMAGED = "damaged-";
const DAMAGED_KEPT_MS = 30 * 24 * 60 * 60 * 1000;

function readIndex(id: string): Index {
	const identity = identityOf(id), file = path.join(placeOf(id), "index.json");
	const none: Index = { schemaVersion: 1, identity, versions: [], rests: Object.create(null) };
	const text = textOf(file);
	if (text === null) return none;
	try {
		const read = JSON.parse(text) as Index;
		if (read?.schemaVersion === 1 && Array.isArray(read.versions) && read.rests && typeof read.rests === "object") return read.identity === identity ? { ...read, rests: Object.assign(Object.create(null), read.rests) } : none;
	} catch { /* damaged */ }
	fs.renameSync(file, path.join(placeOf(id), `${DAMAGED}${Date.now()}`));
	return none;
}

function damagedLiesAside(id: string): boolean {
	const aside = fs.readdirSync(placeOf(id)).filter((name) => name.startsWith(DAMAGED));
	const old = aside.filter((name) => !(Date.now() - Number(name.slice(DAMAGED.length)) < DAMAGED_KEPT_MS));
	for (const name of old) fs.rmSync(path.join(placeOf(id), name), { force: true });
	return aside.length > old.length;
}

function usedBytes(id: string, index: Index): number {
	const each = new Map<string, number>();
	for (const { manifest, bytes } of index.versions) each.set(manifest, bytes);
	for (const { rest } of index.versions) for (const { sha, bytes } of index.rests[rest] ?? []) each.set(sha, bytes);
	return [...each.values()].reduce((sum, bytes) => sum + bytes, 0);
}

/** Drops what is too many or too much, the oldest first, then the bytes nothing names any more. */
function writeIndex(id: string, index: Index): void {
	index.versions = index.versions.slice(-VERSIONS_PER_SKILL);
	while (index.versions.length > 1 && usedBytes(id, index) > SKILL_MAX_BYTES) index.versions.shift();
	const rests = new Set(index.versions.map(({ rest }) => rest));
	for (const rest of Object.keys(index.rests)) if (!rests.has(rest)) delete index.rests[rest];
	writeFileAtomic(path.join(placeOf(id), "index.json"), `${JSON.stringify(index)}\n`, { mode: 0o600 });
	if (damagedLiesAside(id)) return;
	const still = new Set([...index.versions.map(({ manifest }) => manifest), ...Object.values(index.rests).flat().map(({ sha }) => sha)]);
	for (const name of fs.readdirSync(path.join(placeOf(id), "bytes"))) if (!still.has(name)) fs.rmSync(path.join(placeOf(id), "bytes", name), { force: true });
}

function putDown(id: string, bytes: Buffer): string {
	const sha = shaOf(bytes);
	const place = bytesOf(id, sha);
	fs.mkdirSync(path.dirname(place), { recursive: true, mode: 0o700 });
	if (!fs.existsSync(place)) writeFileAtomic(place, bytes, { mode: 0o600 });
	return sha;
}

/** Kept bytes, only while they are the ones that were kept. */
function bytesKept(id: string, sha: string): Buffer | null {
	try {
		const bytes = fs.readFileSync(bytesOf(id, sha));
		return shaOf(bytes) === sha ? bytes : null;
	} catch {
		return null;
	}
}

const versionId = (manifest: string, rest: string): string => sha256(`${manifest}:${rest}`);
const others = (files: readonly string[]): string[] => files.filter((file) => file !== "SKILL.md");

/** The skill as it stands on the disk. */
function standing(id: string): { text: string; version: Omit<Kept, "by"> ; files: string[] } {
	const dir = skillDir(id);
	const text = readSkillFileText(dir, "SKILL.md");
	const listed = listSkillFiles(dir);
	if (!listed) throw new Error(`the files of ${id} can't be listed`);
	const files = others(listed);
	const manifest = shaOf(Buffer.from(text, "utf-8"));
	const rest = skillFilesSha256(dir, files);
	const { identity: _identity, autoUpdate: _autoUpdate, ...record } = readSkillProvenance(dir) ?? ({} as Partial<SkillProvenance>);
	return {
		text,
		files,
		version: { id: versionId(manifest, rest), at: fs.statSync(path.join(dir, "SKILL.md")).mtimeMs, bytes: Buffer.byteLength(text), manifest, rest, ...(record.source ? { record: record as Kept["record"] } : {}) },
	};
}

/** The skill's other files, each with its bytes put aside; nothing where they are too many bytes. */
function keepRest(id: string, index: Index, rest: string, files: readonly string[]): void {
	if (index.rests[rest]) return;
	const dir = skillDir(id);
	if (files.reduce((sum, file) => sum + fs.statSync(path.join(dir, file)).size, 0) > REST_MAX_BYTES) return;
	index.rests[rest] = files.map((file) => {
		const from = path.join(dir, file);
		const bytes = fs.readFileSync(from), source = fileModeAndHead(from);
		return { path: file, sha: putDown(id, bytes), bytes: bytes.length, ...(source && keptFileMode(file, source.mode, source.head) === 0o700 ? { runs: true as const } : {}) };
	});
}

function add(id: string, index: Index, by: SkillVersion["by"], at?: number): void {
	const { text, version } = standing(id);
	if (index.versions.at(-1)?.id === version.id) return;
	putDown(id, Buffer.from(text, "utf-8"));
	index.versions.push({ ...version, at: at ?? version.at, by });
}

/**
 * Makes a change to a skill with what was there kept before it, and what it left after it. `files`: the change may take
 * other files than SKILL.md away. Without room on the disk the change is made all the same, without a version.
 */
export function changeKept<T>(id: string, by: SkillVersion["by"], { files }: { files: boolean }, change: () => T): T {
	const keep = (does: (index: Index) => void): void => {
		try {
			const index = readIndex(id);
			does(index);
			writeIndex(id, index);
		} catch (error) {
			console.warn(`[skills] a version of ${id} could not be kept: ${error instanceof Error ? error.message : String(error)}`);
		}
	};
	keep((index) => {
		// Changed outside the app since, or the first time it is changed at all.
		add(id, index, "outside");
		if (files) {
			const { version, files: list } = standing(id);
			keepRest(id, index, version.rest, list);
		}
	});
	const done = change();
	keep((index) => add(id, index, by, Date.now()));
	return done;
}

/** The versions kept of a skill, oldest first, the last as it is now; none for one that never changed in the app. */
export function skillVersions(id: string): SkillVersion[] {
	const index = readIndex(id);
	if (index.versions.length === 0) return [];
	const { version } = standing(id);
	const all: Kept[] = index.versions.at(-1)!.id === version.id ? index.versions : [...index.versions, { ...version, by: "outside" }];
	return all.map(({ id: its, at, bytes, by, rest }) => ({ id: its, at, bytes, by, ...(rest !== version.rest && !index.rests[rest] ? { wordsOnly: true as const } : {}) }));
}

/** Whether an earlier version holds words somebody wrote in it, in the app or outside it, also where that can't be told just now. */
export function holdsTheirWords(id: string): boolean {
	try {
		if (!fs.existsSync(placeOf(id))) return false;
		const { versions } = readIndex(id);
		// The first one kept is mostly the skill as it came, and then its record names its text.
		return damagedLiesAside(id) || versions.some(({ by, record, manifest }, at) => by === "you" || (by === "outside" && (at > 0 || record?.sha256 !== manifest)));
	} catch {
		return true;
	}
}

function versionOf(id: string, index: Index, version: string): Kept | null {
	return index.versions.find((each) => each.id === version) ?? null;
}

/** A version's SKILL.md and its other files' names with what each holds, for telling what changed; null once it is gone. `files` is missing where they weren't kept. */
export function skillVersionShown(id: string, version: string): { text: string; files?: Record<string, string> } | null {
	const now = standing(id);
	const filesNow = (): Record<string, string> => Object.fromEntries(now.files.map((file) => [file, shaOf(fs.readFileSync(path.join(skillDir(id), file)))]));
	if (now.version.id === version) return { text: now.text, files: filesNow() };
	const index = readIndex(id);
	const kept = versionOf(id, index, version);
	const bytes = kept && bytesKept(id, kept.manifest);
	if (!kept || !bytes) return null;
	const rest = index.rests[kept.rest];
	return { text: bytes.toString("utf-8"), ...(kept.rest === now.version.rest ? { files: filesNow() } : rest ? { files: Object.fromEntries(rest.map((file) => [file.path, file.sha])) } : {}) };
}

export type WentBack = { ok: true; /** Update automatically was on, and is off now: else the next look would bring the newer version back. */ autoUpdateOff?: true } | { ok: false; code: "version-gone" | "skill-changed-meanwhile" };

/**
 * The skill as version `to` had it. What stands there is kept first, so this can be taken back too. `from`: the version
 * the person had before them; the skill changed since then, nothing is done.
 */
export function goBackToSkillVersion(id: string, to: string, from: string): WentBack {
	const now = standing(id);
	if (now.version.id !== from) return { ok: false, code: "skill-changed-meanwhile" };
	const index = readIndex(id);
	const kept = versionOf(id, index, to);
	const manifest = kept && bytesKept(id, kept.manifest);
	if (!kept || !manifest) return { ok: false, code: "version-gone" };
	const text = manifest.toString("utf-8");
	const rest = kept.rest === now.version.rest ? undefined : index.rests[kept.rest]?.map((file) => ({ ...file, content: bytesKept(id, file.sha) }));
	if (rest?.some(({ content }) => content === null)) return { ok: false, code: "version-gone" };
	const { identity: _identity, autoUpdate, ...record } = readSkillProvenance(skillDir(id)) ?? ({} as Partial<SkillProvenance>);
	// With all of that version back, so is where it came from. Only its words back beside newer files, the record of now stays.
	const whole = rest !== undefined || kept.rest === now.version.rest;
	const provenance = (): SkillProvenance => ({ ...((whole ? kept.record : undefined) ?? (record as SkillProvenance)), sha256: sha256(text), ...(index.identity ? { identity: index.identity } : {}) });
	changeKept(id, "back", { files: rest !== undefined }, () => {
		if (!rest) {
			writeSkillFileText(skillDir(id), "SKILL.md", text);
			if (record.source || kept.record) writeSkillProvenance(skillDir(id), provenance());
			return;
		}
		replaceSkillDir(id, (fresh) => {
			fs.writeFileSync(path.join(fresh, "SKILL.md"), text, { mode: 0o600, flag: "wx" });
			for (const { path: file, content, runs } of rest) {
				const place = path.join(fresh, ...file.split("/"));
				fs.mkdirSync(path.dirname(place), { recursive: true, mode: 0o700 });
				fs.writeFileSync(place, content!, { mode: 0o600, flag: "wx" });
				if (runs) fs.chmodSync(place, 0o700);
			}
			if (record.source || kept.record) writeSkillProvenance(fresh, provenance());
		});
	});
	return { ok: true, ...(autoUpdate ? { autoUpdateOff: true as const } : {}) };
}

/** What the person wrote in a skill and hasn't saved: `base` is the skill's text they began from, with its version. */
export interface UnsavedSkill { from: string; base: string; text: string; at: number }

const unsavedPlace = (id: string): string => path.join(placeOf(id), "unsaved.json");

export function readUnsavedSkill(id: string): UnsavedSkill | null {
	const text = textOf(unsavedPlace(id));
	if (text === null) return null;
	try {
		const kept = JSON.parse(text) as UnsavedSkill & { identity: string | null };
		return kept.identity === identityOf(id) && [kept.from, kept.base, kept.text].every((each) => typeof each === "string") ? { from: kept.from, base: kept.base, text: kept.text, at: kept.at } : null;
	} catch {
		return null;
	}
}

/** Whether something typed waits, also where it can't be read just now. */
export function hasUnsaved(id: string): boolean {
	try {
		return readUnsavedSkill(id) !== null;
	} catch {
		return true;
	}
}

export function keepUnsavedSkill(id: string, unsaved: UnsavedSkill): void {
	fs.mkdirSync(placeOf(id), { recursive: true, mode: 0o700 });
	writeFileAtomic(unsavedPlace(id), `${JSON.stringify({ ...unsaved, identity: identityOf(id) })}\n`, { mode: 0o600 });
}

export function dropUnsavedSkill(id: string): void {
	fs.rmSync(unsavedPlace(id), { force: true });
}

/** A text the person let go for the one the skill has: it stands before it among the versions. */
export function keepSkillSetAside(id: string, text: string): void {
	const index = readIndex(id);
	add(id, index, "outside");
	const { version } = standing(id);
	const manifest = putDown(id, Buffer.from(text, "utf-8")), now = Date.now();
	if (manifest === version.manifest) return;
	index.versions.push({ ...version, id: versionId(manifest, version.rest), manifest, bytes: Buffer.byteLength(text), at: now, by: "you" }, { ...version, at: now, by: "back" });
	writeIndex(id, index);
}

/** The skill is deleted: nothing of it stays. */
export function forgetSkillVersions(id: string): void {
	if (isSkillId(id)) fs.rmSync(placeOf(id), { recursive: true, force: true });
}
