import fs from "node:fs";
import path from "node:path";
import { SKILL_CHANGED_MEANWHILE, skillFieldsOf, type SkillText, skillText, type SkillVersions, type SkillVersionText } from "./skill-edit-shapes.js";
import { TEXT_EDITED_MAX_CHARS } from "./room-folder-shapes.js";
import { isRefused, keepTyped, skillAsSaved, skillToEdit } from "./skill-edit.js";
import { editedSkillManifest, getUserSkillFile, librarySkillView, listSkills, resolveLibrarySkillManifest, skillExistsAnySource, skillFieldsIn, skillRoomsByName } from "./skills-library.js";
import { librarySkillFolderView, readLibrary, wholeLibraryManifest } from "./skills-executable.js";
import { keptFileMode, skillOverLimit, SkillTooBigError } from "./skills-import.js";
import { fileModeAndHead, fitSkillName } from "./skills-repo-fetch.js";
import { agentSkillsDir, localSkillProvenance, reserveSkillIdentity, SKILL_PROVENANCE_FILENAME, writeSkillProvenance } from "./skills-store.js";
import { dropUnsavedSkill, goBackToSkillVersion, keepSkillSetAside, skillVersions, skillVersionShown } from "./skill-versions.js";
import { SKILL_NAME_MAX_LENGTH } from "../../web-ui/src/skill-source-copy.js";
import { viewerOf } from "./persistent-agent-status.js";
import { app } from "./server-app.js";

// Changing a skill of the person's own in the app (skill-edit.ts) and its earlier versions (skill-versions.ts). Saving
// is PUT /api/skills/:id (skill-routes.ts). On the computer itself, as every change of a skill is.

type SkillParams = { id?: string; version?: string };
const idOf = (req: { params: unknown }): string => fitSkillName(String((req.params as SkillParams).id ?? ""));
const GONE = { error: "This skill isn't there any more.", code: "skill-gone" };

app.get("/api/skills/:id/edit", async (req, reply) => {
	const open = skillToEdit(idOf(req));
	return reply.code("status" in open ? open.status : 200).send(open);
});

function textIn(value: unknown): value is SkillText {
	const { version, text } = (value ?? {}) as Partial<SkillText>;
	return typeof version === "string" && typeof text === "string" && text.length <= TEXT_EDITED_MAX_CHARS;
}

// What is typed so far, a moment after each pause. `aside`: the person let their text go for the one another window kept.
app.post("/api/skills/:id/edit", { bodyLimit: TEXT_EDITED_MAX_CHARS * 8 + 4096 }, async (req, reply) => {
	const id = idOf(req);
	const { from, base, text, aside } = (req.body ?? {}) as { from?: unknown; base?: unknown; text?: unknown; aside?: unknown };
	if (typeof from !== "string" || typeof text !== "string" || !textIn(base)) return reply.code(400).send({ error: "from, base and text are required" });
	if (text.length > TEXT_EDITED_MAX_CHARS) return reply.code(409).send({ error: "This skill is getting too long to be changed here.", code: "not_editable" });
	if (aside === true) {
		const manifest = getUserSkillFile(id)?.manifest;
		if (typeof manifest !== "string") return reply.code(404).send(GONE);
		let kept = true;
		// Not kept, the page says so and lets nothing go before the person says it again.
		try { keepSkillSetAside(id, editedSkillManifest(id, manifest, skillFieldsOf(text))); } catch { kept = false; }
		return reply.send({ version: from, at: Date.now(), bytes: Buffer.byteLength(text), kept });
	}
	const kept = keepTyped(id, { from, base, text });
	if ("status" in kept) return reply.code(kept.status).send(kept);
	if ("now" in kept) return reply.code(409).send({ error: "another window kept something else meanwhile", code: SKILL_CHANGED_MEANWHILE, now: kept.now });
	return reply.send({ version: kept.kept.version, at: Date.now(), bytes: Buffer.byteLength(text) });
});

app.delete("/api/skills/:id/edit", async (req, reply) => {
	const id = idOf(req);
	if (!getUserSkillFile(id)) return reply.code(404).send(GONE);
	dropUnsavedSkill(id);
	return reply.send({ ok: true });
});

/** A skill of the person's own whose files can be read, or the refusal sent. */
function ownSkill(id: string): { status: number; body: unknown } | null {
	const saved = skillAsSaved(id);
	// A text too long to be changed here still has versions to go back to.
	return isRefused(saved) && !(saved.code === "skill-not-editable" && typeof getUserSkillFile(id)?.manifest === "string") ? { status: saved.status, body: saved } : null;
}

app.get("/api/skills/:id/versions", async (req, reply) => {
	const id = idOf(req);
	const refused = ownSkill(id);
	if (refused) return reply.code(refused.status).send(refused.body);
	return reply.send({ versions: skillVersions(id) } satisfies SkillVersions);
});

app.get("/api/skills/:id/versions/:version", async (req, reply) => {
	const id = idOf(req);
	const refused = ownSkill(id);
	if (refused) return reply.code(refused.status).send(refused.body);
	const shown = skillVersionShown(id, String((req.params as SkillParams).version ?? ""));
	if (!shown) return reply.code(404).send({ error: "That version isn't kept any more.", code: "version-gone" });
	return reply.send({ text: skillText(skillFieldsIn(id, shown.text)), ...(shown.files ? { files: shown.files } : {}) } satisfies SkillVersionText);
});

app.post("/api/skills/:id/versions/back", async (req, reply) => {
	const id = idOf(req);
	const { version, from } = (req.body ?? {}) as { version?: unknown; from?: unknown };
	if (typeof version !== "string" || typeof from !== "string") return reply.code(400).send({ error: "version and from are required" });
	const refused = ownSkill(id);
	if (refused) return reply.code(refused.status).send(refused.body);
	const went = goBackToSkillVersion(id, version, from);
	if (!went.ok) return reply.code(went.code === "version-gone" ? 404 : 409).send({ error: went.code === "version-gone" ? "That version isn't kept any more." : "This skill was just changed somewhere else. Look at it again.", code: went.code });
	return reply.send(went);
});

/** The number behind a copy's name, where the name itself is taken. */
function freeCopyId(name: string): string {
	for (let at = 1; ; at++) {
		const end = at === 1 ? "-copy" : `-copy-${at}`;
		const id = `${name.slice(0, SKILL_NAME_MAX_LENGTH - end.length).replace(/-+$/, "")}${end}`;
		if (!skillExistsAnySource(id)) return id;
	}
}

/** A file's bytes, never through a link put in its place since its folder was listed. */
function plainBytes(file: string): Buffer {
	const fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0) | (fs.constants.O_NONBLOCK ?? 0));
	try {
		const opened = fs.fstatSync(fd);
		if (!opened.isFile() || opened.nlink !== 1) throw new Error(`${file} is not a plain file of its own`);
		return fs.readFileSync(fd);
	} finally {
		fs.closeSync(fd);
	}
}

// A skill the app doesn't own, one that comes with it or from the folder shared with other programs, is never changed:
// the person gets a copy of their own, with its files, and changes that. The rooms keep the one they have.
app.post("/api/skills/:id/copy", async (req, reply) => {
	const name = String((req.params as SkillParams).id ?? "");
	const listed = listSkills().find((skill) => skill.name === name);
	if (!listed) return reply.code(404).send(GONE);
	const skill = listed.unreadable || listed.nameTaken ? null : resolveLibrarySkillManifest(name);
	if (!skill) return reply.code(409).send({ error: "exxperts can't read this skill's files, so it can't be copied.", code: "skill-not-editable" });
	const folder = librarySkillFolderView(name, readLibrary()).folder;
	const id = freeCopyId(name);
	const manifest = editedSkillManifest(id, wholeLibraryManifest(skill), { ...skillFieldsIn(name, wholeLibraryManifest(skill)), name: `${listed.displayName || listed.name} (my copy)` });
	const files = folder?.files ?? [];
	const overLimit = skillOverLimit(1 + files.length, files.reduce((sum, file) => sum + fs.lstatSync(path.join(folder!.skillDir, file)).size, Buffer.byteLength(manifest)));
	if (overLimit) return reply.code(413).send({ error: new SkillTooBigError(overLimit).message });
	const to = path.join(agentSkillsDir(), id);
	const identity = reserveSkillIdentity(to);
	try {
		for (const file of files) {
			const from = path.join(folder!.skillDir, file), place = path.join(to, file);
			// The app's own record takes this place in every skill of the person's.
			if (file === SKILL_PROVENANCE_FILENAME) continue;
			fs.mkdirSync(path.dirname(place), { recursive: true, mode: 0o700 });
			const source = fileModeAndHead(from);
			fs.writeFileSync(place, plainBytes(from), { mode: 0o600, flag: "wx" });
			if (source) fs.chmodSync(place, keptFileMode(file, source.mode, source.head));
		}
		fs.writeFileSync(path.join(to, "SKILL.md"), manifest, { mode: 0o600, flag: "wx" });
		writeSkillProvenance(to, { ...localSkillProvenance(manifest), license: listed.license, identity });
	} catch (error) {
		fs.rmSync(to, { recursive: true, force: true });
		req.log.warn({ err: error }, "copying a skill failed");
		return reply.code(500).send({ error: "This skill couldn't be copied. Try again." });
	}
	const made = listSkills().find((each) => each.name === id)!;
	return reply.code(201).send(librarySkillView(made, skillRoomsByName(await viewerOf(req), req)));
});
