import { useRef, useState } from "react";
import { mergeTexts } from "../../../web-server/src/merge-texts";
import { skillFieldsOf, skillText, type SkillText, type SkillToEdit } from "../../../web-server/src/skill-edit-shapes";
import { copyPlainText } from "../answer-copy";
import { serverSentence } from "../api";
import { dropTyped, keepTyped, openSkillToEdit, saveSkill } from "../skill-edit-api";
import { DISCARD_QUESTION, DISCARD_SKILL_CHANGES, COPY_MY_TEXT, KEEP_MINE, SAVE_AS_NEW_SKILL, SAVE_SKILL, SKILL_CLASH_LINE, SKILL_DAMAGED_EDIT_LINE, SKILL_GONE_LINE, SKILL_INSTRUCTIONS_NEEDED_LINE, SKILL_LOOSE_LINE, SKILL_NOT_KEPT_YET, SKILL_NOT_SAVED_YET, SKILL_ONLY_HERE_LINE, SKILL_OTHER_TAKEN_LINE, SKILL_SAVE_FAILED_LINE, SKILL_SAVED_LINE, SKILL_SAVED_TOGETHER_LINE, skillEditLead, TAKE_THE_OTHER } from "../skill-edit-copy";
import { SKILL_DESCRIPTION_FIELD, skillPickNameLine } from "../skill-source-copy";
import { createSkill, type SkillDetail, skillRefusalLine } from "../skills-api";
import { confirmDialog } from "./confirm-dialog";
import type { EditPlace } from "./file-edit/edit-place";
import { draftStart, type FileDraft, dropFileDraft } from "./file-edit/file-draft";
import { FileSaver, type SaveState } from "./file-edit/file-saver";
import { type WritingHandle, WritingPage } from "./file-edit/WritingPage";
import { PaneBack, PaneFoot, PaneHeader } from "./pane-header";
import { useNeededFields } from "./settings-dialog";
import { useEscapeKey } from "./use-escape-key";

/**
 * A skill open for writing, in the place of its page. Rooms use a skill at any moment, so what is typed is only kept
 * beside it, by the same saver a file has, and goes into it when the person presses Save. It loads with the first Edit.
 */

export interface SkillEditorProps {
	skill: SkillDetail;
	company: boolean;
	opened: SkillToEdit;
	/** What was typed before and never reached the app. */
	draft: FileDraft | null;
	draftKey: string;
	/** It is saved, or the person took the other text. */
	onSaved: (line: string) => void;
	onLeave: () => void;
}

// Text copied from some programs carries U+2028 or U+2029, line breaks nobody sees.
const oneLine = (typed: string): string => typed.replace(/\s*[\r\n\u2028\u2029]+\s*/g, " ");

export default function SkillEditor({ skill, company, opened, draft, draftKey, onSaved, onLeave }: SkillEditorProps) {
	const id = skill.name;
	/** The skill's own text the person began from: Save goes over this one. */
	const base = useRef<SkillText>(opened.base);
	const saver = useRef<FileSaver | null>(null);
	const page = useRef<WritingHandle | null>(null);
	/** The text is in the skill, or let go: nothing of it is kept beside it any more. */
	const done = useRef(false);
	const discarded = useRef(false);
	const first = useRef(skillFieldsOf(draft?.text ?? opened.now.text)).current;
	const head = useRef({ name: first.name, line: first.line });
	const [{ name, line }, setHead] = useState(head.current);
	const [kept, setKept] = useState<SaveState>({ state: "saved" });
	const keptNow = useRef(kept);
	keptNow.current = kept;
	const [copied, setCopied] = useState(false);
	const [changed, setChanged] = useState((draft?.text ?? opened.now.text) !== opened.base.text);
	const [busy, setBusy] = useState(false);
	const [failed, setFailed] = useState<string | null>(null);
	const [clash, setClash] = useState<SkillText | null>(null);
	const [gone, setGone] = useState(false);
	const [empty, setEmpty] = useState(false);
	const needed = useNeededFields();
	const nameField = useRef<HTMLInputElement | null>(null);
	const lineField = useRef<HTMLTextAreaElement | null>(null);

	const read = (): string => skillText({ ...head.current, instructions: page.current!.read() });
	const write = (next: { name: string; line: string }) => { head.current = next; setHead(next); };
	const show = (text: string) => {
		const fields = skillFieldsOf(text);
		write({ name: fields.name, line: fields.line });
		page.current?.show(fields.instructions);
	};
	const typed = () => {
		setChanged(true);
		setFailed(null);
		setEmpty(false);
		saver.current?.touched();
	};

	const place: EditPlace = {
		key: draftKey,
		read: async (signal) => (await openSkillToEdit(id, signal)).now,
		async write({ from, text, aside }, keepalive) {
			if (done.current) return new Response(JSON.stringify({ version: from }));
			const answer = await keepTyped(id, { from, base: base.current, text, ...(aside ? { aside } : {}) }, keepalive);
			if (answer.status === 404) setGone(true);
			return answer;
		},
		changed: () => {},
	};
	const bind = (handle: WritingHandle) => {
		page.current = handle;
		const saves = saver.current = new FileSaver({
			place, read, show,
			start: draftStart(opened.now, draft), draft,
			onState: (state) => { keptNow.current = state; setKept(state); if (state.state === "saved" && page.current) setChanged(read() !== base.current.text); },
		});
		saves.begin(opened.now);
		const pageGoes = () => saves.pageGoes();
		const hidden = () => { if (document.visibilityState === "hidden") void saves.save(); };
		window.addEventListener("pagehide", pageGoes);
		document.addEventListener("visibilitychange", hidden);
		return () => {
			window.removeEventListener("pagehide", pageGoes);
			document.removeEventListener("visibilitychange", hidden);
			saves.leave();
			if (discarded.current) dropFileDraft(draftKey);
			page.current = null;
		};
	};

	/** What the browser holds of this go goes with it; another window's own words stay there. */
	const leaveWith = async (does: () => void) => {
		done.current = true;
		await saver.current!.save();
		does();
	};
	/** One thing at a time, and nothing once the page has turned. */
	const inTurn = async (does: () => Promise<string | null>) => {
		if (busy) return;
		setBusy(true);
		setFailed(null);
		const line = await does().catch(() => SKILL_SAVE_FAILED_LINE);
		if (!page.current) return;
		setFailed(line);
		setBusy(false);
	};

	/** Saves over the skill as it is now. Changed meanwhile, both are put together; where they can't be, the person is asked. Gives what went wrong. */
	async function putDown(said: string): Promise<string | null> {
		// What is on its way beside the skill is there first: after the save it would stand there as something not saved yet.
		if (!(await saver.current!.save()) && keptNow.current.state === "asks") return null;
		for (;;) {
			if (!page.current) return null;
			const text = read();
			const answer = await saveSkill(id, base.current.version, skillFieldsOf(text), saver.current!.version);
			if (!page.current) return null;
			if (answer.ok) {
				if (read() === text) { await leaveWith(() => onSaved(said)); return null; }
				// Written on while it was saved: that goes on from the skill as it is now.
				base.current = (await openSkillToEdit(id)).base;
				saver.current!.touched();
				return null;
			}
			const why = (await answer.json().catch(() => null)) as { now?: SkillText } | null;
			if (answer.status === 404) { setGone(true); return null; }
			if (answer.status !== 409 || !why?.now) return serverSentence(why) ?? SKILL_SAVE_FAILED_LINE;
			const both = mergeTexts(base.current.text, text, why.now.text);
			if ("clash" in both) { setClash(why.now); return null; }
			base.current = why.now;
			if (both.text !== text) show(both.text);
			said = SKILL_SAVED_TOGETHER_LINE;
		}
	}

	const asks = clash !== null || kept.state === "asks";
	const save = () => {
		if (asks || gone) return;
		if (!needed.filled([[name, nameField.current], [line, lineField.current]])) return;
		if (!page.current!.read().trim()) { setEmpty(true); page.current!.focus(); return; }
		void inTurn(() => putDown(SKILL_SAVED_LINE));
	};
	const choose = (which: "mine" | "theirs") => {
		if (kept.state === "asks") return saver.current!.choose(which);
		const other = clash!;
		void inTurn(async () => {
			if (which === "mine") {
				base.current = other;
				setClash(null);
				return putDown(SKILL_SAVED_LINE);
			}
			// What is typed while it is kept is kept too.
			for (let text = ""; text !== read();) {
				text = read();
				if (!(await saveSkill(id, other.version, skillFieldsOf(text), saver.current!.version, true)).ok) return SKILL_SAVE_FAILED_LINE;
				if (!page.current) return null;
			}
			await leaveWith(() => onSaved(SKILL_OTHER_TAKEN_LINE));
			return null;
		});
	};
	const again = () => void inTurn(async () => {
		const { instructions } = skillFieldsOf(read());
		try {
			await createSkill({ id, displayName: name.trim(), description: line.trim(), instructions: instructions.trim() });
		} catch (error) {
			return skillRefusalLine(error);
		}
		await leaveWith(() => onSaved(SKILL_SAVED_LINE));
		return null;
	});
	const discard = async () => {
		if (!(await confirmDialog(DISCARD_QUESTION))) return;
		void inTurn(async () => {
			// What is on its way is there first, so that it doesn't come after.
			await saver.current!.save();
			if (!gone) await dropTyped(id);
			discarded.current = true;
			dropFileDraft(draftKey);
			await leaveWith(onLeave);
			return null;
		});
	};
	/** The words stand only on this page: it doesn't close over them. */
	const loose = (kept.state === "late" || kept.state === "refused") && kept.loose;
	const leave = async () => {
		await saver.current?.save();
		const now = keptNow.current;
		if (page.current && now.state !== "asks" && !((now.state === "late" || now.state === "refused") && now.loose)) onLeave();
	};
	const copyMine = async () => { setCopied(await copyPlainText(read())); };
	const copyButton = <button type="button" className="rs-btn rs-btn-sm" onClick={() => void copyMine()}>{copied ? "Copied" : COPY_MY_TEXT}</button>;
	const onlyHere = kept.state === "asks" && kept.onlyHere === true;
	useEscapeKey(() => void leave());

	const nameNeeded = needed.field("name", name), lineNeeded = needed.field("description", line);
	const word = kept.state === "late" || kept.state === "refused" ? SKILL_NOT_KEPT_YET : changed ? SKILL_NOT_SAVED_YET : null;
	const lead = skillEditLead(skill.rooms.map((room) => room.name), company, Math.max(0, skill.fileCount - 1));
	return (
		<>
			<PaneHeader
				back={<PaneBack aria-label={`Back to ${skill.displayName || id}`} onClick={() => void leave()} />}
				title={skill.displayName || id}
				actions={<>
					{changed && <button type="button" className="rs-btn rs-btn-quiet" disabled={busy} onClick={() => void discard()}>{DISCARD_SKILL_CHANGES}</button>}
					<button type="button" className="rs-btn rs-btn-primary" disabled={busy || gone || asks || !(changed || opened.damaged)} aria-busy={busy} onClick={save}>{SAVE_SKILL}</button>
				</>}
			/>
			<div className="skill-edit">
				{opened.damaged && <p className="skill-message skill-edit-damaged">{SKILL_DAMAGED_EDIT_LINE}</p>}
				{failed && <p className="skill-message skill-message-failed" role="alert">{failed}</p>}
				{gone && (
					<div className="skill-message skill-message-failed" role="alert">
						<span>{SKILL_GONE_LINE}</span>
						<button type="button" className="rs-btn rs-btn-sm" disabled={busy} onClick={again}>{SAVE_AS_NEW_SKILL}</button>
					</div>
				)}
				{asks && (
					<div className="file-edit-ask" role="group" aria-label="Two changes in the same place">
						<p role="alert">{onlyHere ? SKILL_ONLY_HERE_LINE : SKILL_CLASH_LINE}</p>
						<div>
							{onlyHere && copyButton}
							<button type="button" className="rs-btn rs-btn-sm" disabled={busy} onClick={() => choose("theirs")}>{TAKE_THE_OTHER}</button>
							<button type="button" className="rs-btn rs-btn-sm rs-btn-primary" disabled={busy} onClick={() => choose("mine")}>{KEEP_MINE}</button>
						</div>
					</div>
				)}
				{loose && (
					<div className="file-edit-ask" role="group" aria-label="Not kept">
						<p role="alert">{SKILL_LOOSE_LINE}</p>
						<div>{copyButton}</div>
					</div>
				)}
				<label className="skill-edit-field">
					<span>Name</span>
					<input ref={nameField} type="text" value={name} {...nameNeeded.props} onChange={(event) => { write({ ...head.current, name: oneLine(event.target.value) }); typed(); }} />
					{nameNeeded.line || (name.trim() !== first.name && <span className="skill-field-help">{skillPickNameLine(id)}</span>)}
				</label>
				<label className="skill-edit-field">
					<span>{SKILL_DESCRIPTION_FIELD.label}</span>
					<textarea ref={lineField} rows={1} value={line} {...lineNeeded.props} onKeyDown={(event) => { if (event.key === "Enter") event.preventDefault(); }} onChange={(event) => { write({ ...head.current, line: oneLine(event.target.value) }); typed(); }} />
					{lineNeeded.line || <span className="skill-field-help">{SKILL_DESCRIPTION_FIELD.help}</span>}
				</label>
				<div className="skill-edit-field skill-edit-instructions">
					<span aria-hidden="true">Instructions</span>
					<div className="skill-edit-page">
						<WritingPage text={first.instructions} as="page" name="Instructions" end={word && <span className="file-edit-saved is-not" role="status">{word}</span>} onTyped={typed} onSave={save} bind={bind}>
							{kept.state === "refused" && !gone && !loose && <p className="file-edit-line" role="alert">{kept.line} Your text is still here.</p>}
						</WritingPage>
					</div>
					{empty && <span className="settings-needed-line" role="alert">{SKILL_INSTRUCTIONS_NEEDED_LINE}</span>}
				</div>
				<PaneFoot>{lead}</PaneFoot>
			</div>
		</>
	);
}
