import { useEffect, useMemo, useState } from "react";
import { skillFieldsOf, type SkillVersion, type SkillVersionText } from "../../../web-server/src/skill-edit-shapes";
import { goBackToSkill, readSkillVersion } from "../skill-edit-api";
import { EARLIER_VERSIONS, GO_BACK_BEFORE, SKILL_VERSION_DID, SKILL_WORDS_ONLY_LINE, UNDO_SKILL_CHANGE } from "../skill-edit-copy";
import { SKILL_UPDATE_CHANGE_GROUPS } from "../skill-source-copy";
import { markdownWords } from "./file-peek";
import { ChangeLine, type ChangeRow, changeRows, changeSaid, changesIn, moment, MOST_ROWS } from "./file-versions";
import { PaneBack, PaneHeader } from "./pane-header";

/** How a skill changed, one change at a time, and the way back: as a file's changes are shown (file-versions.tsx), with what changed among its other files. */

const wordsOf = (instructions: string): string[] => instructions.split(/\r?\n/).map((line) => markdownWords(line));

function rowsBetween(was: string, is: string): ChangeRow[] {
	const [before, now] = [skillFieldsOf(was), skillFieldsOf(is)];
	const field = (label: string, from: string, to: string): ChangeRow[] => (from === to ? [] : changeRows([`${label}: ${from}`], [`${label}: ${to}`]));
	return [...field("Name", before.name, now.name), ...field("Description", before.line, now.line), ...changeRows(wordsOf(before.instructions), wordsOf(now.instructions))];
}

type FileGroup = keyof typeof SKILL_UPDATE_CHANGE_GROUPS;
/** The other files a change brought, took away or changed; none where one side wasn't kept. */
function filesBetween(was: Record<string, string> | undefined, is: Record<string, string> | undefined): [FileGroup, string[]][] {
	if (!was || !is) return [];
	const groups: [FileGroup, string[]][] = [
		["added", Object.keys(is).filter((file) => !Object.hasOwn(was, file))],
		["removed", Object.keys(was).filter((file) => !Object.hasOwn(is, file))],
		["changed", Object.keys(is).filter((file) => Object.hasOwn(was, file) && was[file] !== is[file])],
	];
	return groups.filter(([, files]) => files.length > 0);
}

export function SkillVersionsPage({ id, name, versions, onBack, onWentBack }: { id: string; name: string; versions: SkillVersion[]; onBack: () => void; /** `from`: the version it had, for taking this back. */ onWentBack: (from: string, autoUpdateOff: boolean) => void }) {
	const all = useMemo(() => changesIn(versions), [versions]);
	const [picked, setPicked] = useState<number | null>(null);
	const at = picked !== null && picked < all.length ? picked : all.length - 1;
	const { now, before } = all[at] ?? {};
	const [texts, setTexts] = useState<ReadonlyMap<string, SkillVersionText | null>>(new Map());
	const [failed, setFailed] = useState<string | null>(null);
	const [going, setGoing] = useState(false);
	useEffect(() => {
		let gone = false;
		for (const version of new Set([now?.id, before?.id])) {
			if (version === undefined || texts.has(version)) continue;
			readSkillVersion(id, version).catch(() => null).then((text) => { if (!gone) setTexts((known) => new Map(known).set(version, text)); });
		}
		return () => { gone = true; };
	}, [id, now?.id, before?.id]);
	const [is, was] = [now && texts.get(now.id), before && texts.get(before.id)];
	const rows = useMemo(() => (is && was ? rowsBetween(was.text, is.text) : null), [is, was]);
	const files = is && was ? filesBetween(was.files, is.files) : [];
	const head = <PaneHeader back={<PaneBack aria-label={`Back to ${name}`} onClick={onBack} />} title={EARLIER_VERSIONS} beside={name} />;
	if (!now || !before) return head;

	const goBack = async () => {
		setGoing(true);
		setFailed(null);
		try {
			const { autoUpdateOff } = await goBackToSkill(id, before.id, versions.at(-1)!.id);
			onWentBack(versions.at(-1)!.id, autoUpdateOff === true);
		} catch (error) {
			setFailed(error instanceof Error && error.message ? error.message : "That didn't work. The skill is as it was.");
			setGoing(false);
		}
	};
	const did = SKILL_VERSION_DID[now.by];
	const said = rows && (changeSaid(rows) || (files.length ? "Other files changed" : ""));
	return (
		<>
			{head}
			<div className="skill-versions">
				{all.length > 1 && (
					<ol className="fv-list" aria-label={`Changes to ${name}`}>
						{all.map(({ now: version }, index) => ({ version, index })).reverse().map(({ version, index }) => (
							<li key={`${index}:${version.id}`}>
								<button type="button" className="fv-pick" aria-current={index === at} onClick={() => { setPicked(index); setFailed(null); }}>
									<span className="fv-when">{moment(version.at)}</span>
									<span className="fv-who">{SKILL_VERSION_DID[version.by]}</span>
								</button>
							</li>
						))}
					</ol>
				)}
				<div className="fv-head">
					<div className="fv-title">
						<h3>{said || did}</h3>
						{all.length === 1 && <p>{said ? `${did}, ${moment(now.at).replace(/^[TY]/, (letter) => letter.toLowerCase())}` : moment(now.at)}</p>}
					</div>
					<button type="button" className="rs-btn rs-btn-sm" disabled={going} onClick={() => void goBack()}>{at === all.length - 1 ? UNDO_SKILL_CHANGE : GO_BACK_BEFORE}</button>
				</div>
				{failed && <p className="fv-note" role="alert">{failed}</p>}
				{before.wordsOnly && <p className="fv-note">{SKILL_WORDS_ONLY_LINE}</p>}
				{rows === null ? (is === undefined || was === undefined ? <p className="fv-note" aria-busy="true">Comparing…</p> : <p className="fv-note">These two versions can't be compared here.</p>)
					: rows.length > 0 ? <div className="fv-lines">{rows.slice(0, MOST_ROWS).map((row, index) => <ChangeLine key={index} row={row} />)}{rows.length > MOST_ROWS && <p className="fv-note">There is more than fits here.</p>}</div>
					: files.length === 0 && <p className="fv-note">The words are the same. Only how the file is written changed.</p>}
				{files.length > 0 && (
					<div className="settings-rows">
						{files.map(([group, paths]) => (
							<div key={group} className="settings-row">
								<span className="settings-row-label">{SKILL_UPDATE_CHANGE_GROUPS[group]}</span>
								<span className="settings-row-value skill-versions-files">{paths.join(", ")}</span>
							</div>
						))}
					</div>
				)}
			</div>
		</>
	);
}
