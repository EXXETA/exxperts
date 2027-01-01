import { type ComponentType, type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { SkillToEdit, SkillVersion } from "../../../web-server/src/skill-edit-shapes";
import { ApiRequestError } from "../api";
import { copySkill, dropTyped, goBackToSkill, openSkillToEdit, readSkillVersions } from "../skill-edit-api";
import { DISCARD_QUESTION, DISCARD_SKILL_CHANGES, EARLIER_VERSIONS, EDIT_SKILL, EDIT_SKILL_COPY, KEEP_EDITING, SKILL_AUTO_UPDATE_OFF_LINE, SKILL_DAMAGED_LINE, SKILL_NOT_OPENED_LINE, SKILL_UNSAVED_LINE, SKILL_WENT_BACK_LINE } from "../skill-edit-copy";
import { setSkillAutoUpdate, type SkillDetail } from "../skills-api";
import { confirmDialog } from "./confirm-dialog";
import { dropFileDraft, type FileDraft, readFileDraft } from "./file-edit/file-draft";
import { changedTimes } from "./file-versions";
import { PageRow } from "./pane-header";
import type { SkillEditorProps } from "./skill-editor";
import { SkillVersionsPage } from "./skill-versions";

/**
 * What a skill's page has for changing the skill: Edit in its head, a line about what isn't saved yet, a row that leads
 * to its earlier versions, and the page that takes its place while it is written on or compared.
 */

export const skillDraftKey = (id: string): string => `skill:${id}`;

const load = () => import("./skill-editor");

type Phase = { at: "page" } | { at: "opening" } | { at: "editing"; Editor: ComponentType<SkillEditorProps>; opened: SkillToEdit; draft: FileDraft | null } | { at: "versions"; versions: SkillVersion[] };
interface Said { line: string; /** Takes back the way back. */ undo?: { to: string; autoUpdate: boolean } }

export interface SkillEdit { /** In place of the skill's page. */ page: ReactNode; button: ReactNode; notes: ReactNode; row: ReactNode; /** Lets go what the browser still holds, once the skill is deleted: another one of its name starts anew. */ forget: () => void }

export function useSkillEdit(skill: SkillDetail, { may, company, start, onChanged, onCopied }: {
	/** The person may change skills here. */
	may: boolean;
	company: boolean;
	/** Opens for writing at once, with this line on it once it is left. */
	start?: string;
	/** The skill is another now: the page and the library are read again. */
	onChanged: () => Promise<void>;
	/** A copy was made, by its id, of the skill of that name. */
	onCopied: (id: string, of: string) => void;
}): SkillEdit {
	const id = skill.name, name = skill.displayName || skill.name;
	const [phase, setPhase] = useState<Phase>({ at: "page" });
	const [said, setSaid] = useState<Said | null>(start ? { line: start } : null);
	const [failed, setFailed] = useState<string | null>(null);
	const button = useRef<HTMLButtonElement | null>(null), row = useRef<HTMLDivElement | null>(null), top = useRef<HTMLSpanElement | null>(null);
	const came = useRef<Phase["at"]>("page");
	const own = skill.source === "user" && !skill.protected;
	const usable = may && !skill.unreadable && !skill.nameTaken;
	const unsaved = own && usable && (skill.unsaved === true || readFileDraft(skillDraftKey(id)) !== null);

	// Each page opens at its top, and the keys come back to what led away.
	useLayoutEffect(() => {
		const from = came.current;
		came.current = phase.at;
		if (phase.at === "opening" || (phase.at === "page" && from !== "editing" && from !== "versions")) return;
		(top.current ?? button.current)?.closest(".settings-dialog-pane")?.scrollTo({ top: 0 });
		if (phase.at === "page" && (document.activeElement === document.body || document.activeElement === null)) (from === "versions" ? row.current?.querySelector("button") ?? button.current : button.current)?.focus({ preventScroll: true });
	}, [phase.at]);

	const open = async () => {
		setPhase({ at: "opening" });
		setFailed(null);
		try {
			const [{ default: Editor }, opened] = await Promise.all([load(), openSkillToEdit(id)]);
			setPhase({ at: "editing", Editor, opened, draft: readFileDraft(skillDraftKey(id)) });
		} catch (error) {
			setFailed(error instanceof ApiRequestError && error.code === "skill-not-editable" ? error.message : SKILL_NOT_OPENED_LINE);
			setPhase({ at: "page" });
		}
	};
	const edit = () => { setSaid(null); void open(); };
	useEffect(() => { if (start && own && usable) void open(); }, []);

	const back = (next: Said | null) => {
		// The page as it is now stands there at once, not the one from before the change.
		void onChanged().finally(() => { setSaid(next); setPhase({ at: "page" }); });
	};
	const copy = async () => {
		setPhase({ at: "opening" });
		setFailed(null);
		try {
			onCopied((await copySkill(id)).name, name);
		} catch (error) {
			setFailed(error instanceof Error ? error.message : SKILL_NOT_OPENED_LINE);
		}
		setPhase({ at: "page" });
	};
	const showVersions = async () => {
		setFailed(null);
		try {
			setPhase({ at: "versions", versions: (await readSkillVersions(id)).versions });
			setSaid(null);
		} catch {
			setFailed("Its earlier versions couldn't be read. Try again.");
		}
	};
	const discard = async () => {
		if (!(await confirmDialog(DISCARD_QUESTION))) return;
		try {
			await dropTyped(id);
			dropFileDraft(skillDraftKey(id));
			await onChanged();
		} catch {
			setFailed("That didn't work. Your changes are still there.");
		}
	};
	const undo = async ({ to, autoUpdate }: NonNullable<Said["undo"]>) => {
		setFailed(null);
		try {
			const { versions } = await readSkillVersions(id);
			await goBackToSkill(id, to, versions.at(-1)!.id);
			if (autoUpdate) await setSkillAutoUpdate(id, true);
			back(null);
		} catch (error) {
			setFailed(error instanceof Error ? error.message : "That didn't work. Try again.");
		}
	};

	const at = <span ref={top} hidden />;
	const page = phase.at === "editing" ? <>{at}<phase.Editor skill={skill} company={company} opened={phase.opened} draft={phase.draft} draftKey={skillDraftKey(id)} onSaved={(line) => back({ line })} onLeave={() => back(said)} /></>
		: phase.at === "versions" ? <>{at}<SkillVersionsPage id={id} name={name} versions={phase.versions} onBack={() => setPhase({ at: "page" })} onWentBack={(from, autoUpdate) => back({ line: autoUpdate ? `${SKILL_WENT_BACK_LINE} ${SKILL_AUTO_UPDATE_OFF_LINE}` : SKILL_WENT_BACK_LINE, undo: { to: from, autoUpdate } })} /></>
		: null;
	return {
		page,
		forget: () => dropFileDraft(skillDraftKey(id)),
		button: usable && (
			<button ref={button} type="button" className="rs-btn rs-btn-sm" disabled={phase.at === "opening"} onPointerEnter={() => { if (own) void load().catch(() => {}); }} onClick={() => (own ? edit() : void copy())}>{!own ? EDIT_SKILL_COPY : unsaved ? KEEP_EDITING : EDIT_SKILL}</button>
		),
		notes: (failed || said || unsaved || (usable && skill.damaged)) && (
			<div className="skill-edit-notes">
				{failed && <p className="skill-message skill-message-failed" role="alert">{failed}</p>}
				{said && (
					<div className="skill-message skill-message-done" role="status">
						<span>{said.line}</span>
						{said.undo && <button type="button" className="rs-btn rs-btn-sm" onClick={() => void undo(said.undo!)}>Undo</button>}
					</div>
				)}
				{usable && skill.damaged && <p className="skill-message skill-message-failed">{SKILL_DAMAGED_LINE}</p>}
				{unsaved && (
					<div className="skill-message">
						<span>{SKILL_UNSAVED_LINE}</span>
						<button type="button" className="rs-btn rs-btn-quiet rs-btn-sm" onClick={() => void discard()}>{DISCARD_SKILL_CHANGES}</button>
					</div>
				)}
			</div>
		),
		row: usable && own && skill.changes ? <div ref={row} className="skill-edit-versions-row"><PageRow label={EARLIER_VERSIONS} value={changedTimes(skill.changes)} opens="skill-versions" onOpen={() => void showVersions()} /></div> : null,
	};
}
