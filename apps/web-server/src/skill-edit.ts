import path from "node:path";
import { type SkillText, skillText, type SkillToEdit } from "./skill-edit-shapes.js";
import { TEXT_EDITED_MAX_CHARS } from "./room-folder-shapes.js";
import { getUserSkillFile, skillFieldsIn, skillHeadDamaged } from "./skills-library.js";
import { agentSkillsDir, readSkillFileHead, readSkillIdentity, sha256 } from "./skills-store.js";
import { dropUnsavedSkill, keepUnsavedSkill, readUnsavedSkill } from "./skill-versions.js";

/**
 * A skill of the person's own while they write in it. Rooms use a skill at any moment, so what is typed never goes
 * into it by itself: it is kept beside the skill, where a power cut or a closed window doesn't lose it, until the
 * person saves. Saving is one write of the whole SKILL.md (skill-routes.ts), so a room reads the old text or the new.
 */

export type SkillNotEditable = { status: 404 | 409; code: "skill-gone" | "skill-not-editable"; error: string };

const GONE: SkillNotEditable = { status: 404, code: "skill-gone", error: "This skill isn't there any more." };
const notEditable = (error: string): SkillNotEditable => ({ status: 409, code: "skill-not-editable", error });

/** The skill's own text as it stands in its file, or why it can't be changed here. */
export function skillAsSaved(id: string): SkillText | SkillNotEditable {
	const found = getUserSkillFile(id);
	if (!found) return GONE;
	const dir = path.join(agentSkillsDir(), id);
	if (found.manifest === null || readSkillIdentity(dir) === "unreadable") return notEditable("exxperts can't read this skill's files, so it can't be changed here.");
	if (found.manifest.length > TEXT_EDITED_MAX_CHARS) return notEditable("This skill is too long to be changed here. Change its SKILL.md with a text editor.");
	// Decoded and written again, a text in an older code would come back damaged.
	if (Buffer.byteLength(found.manifest) !== readSkillFileHead(dir, "SKILL.md", 0).bytes || found.manifest.includes("\0")) return notEditable("This skill's file isn't plain text as exxperts writes it, so it can't be changed here.");
	return { version: sha256(found.manifest), text: skillText(skillFieldsIn(id, found.manifest)) };
}

export const isRefused = (skill: SkillText | SkillNotEditable): skill is SkillNotEditable => "status" in skill;

const unsavedAsText = (text: string): SkillText => ({ version: sha256(`unsaved:${text}`), text });

export function skillToEdit(id: string): SkillToEdit | SkillNotEditable {
	const saved = skillAsSaved(id);
	if (isRefused(saved)) return saved;
	const unsaved = readUnsavedSkill(id);
	const damaged = skillHeadDamaged(getUserSkillFile(id)!.manifest!) ? { damaged: true as const } : {};
	if (!unsaved) return { now: saved, base: saved, ...damaged };
	return { now: unsavedAsText(unsaved.text), base: { version: unsaved.from, text: unsaved.base }, unsavedAt: unsaved.at, ...damaged };
}

/**
 * As a skill is saved: what waited beside it goes with the save, but never what another window kept there since. `waits`
 * is the version the page last knew there, `text` what it saves. A page from before this was asked names none.
 */
export function letUnsavedGo(id: string, waits: unknown, text: string): void {
	const unsaved = typeof waits === "string" ? readUnsavedSkill(id) : null;
	if (!unsaved || unsaved.text === text || unsavedAsText(unsaved.text).version === waits) dropUnsavedSkill(id);
}

/**
 * Keeps what the person has typed so far. `from` is the version they typed over, the skill's own or what was kept last:
 * another window kept something else meanwhile, and the page puts both together. `base` is the skill they began from.
 */
export function keepTyped(id: string, { from, base, text }: { from: string; base: SkillText; text: string }): { kept: SkillText } | { now: SkillText } | SkillNotEditable {
	const open = skillToEdit(id);
	if ("status" in open) return open;
	const typed = unsavedAsText(text);
	if (open.now.text === text) return { kept: open.now };
	// Without anything kept, the skill itself may be another by now: that is looked at when the person saves.
	if (open.unsavedAt !== undefined && open.now.version !== from) return { now: open.now };
	if (text === base.text) {
		dropUnsavedSkill(id);
		return { kept: base };
	}
	keepUnsavedSkill(id, { from: base.version, base: base.text, text, at: Date.now() });
	return { kept: typed };
}
