import { type ReactNode, useContext, useEffect, useRef, useState } from "react";
import { MAX_CONNECTOR_NAME_LENGTH } from "../../../web-server/src/connector-form";
import { missingField } from "../../../web-server/src/connector-setup";
import { CONNECTOR_WORDS } from "../connector-rows";
import { ADD_TO_THIS_ROOM, AddsToRoomContext } from "../in-room-adding";
import { PLUGIN_WORDS as WORDS } from "../plugin-words";
import { addPlugin, lookAtPlugin, type PluginAddedAnswer, type PluginReview as Review } from "../plugins-api";
import { SetupFields, type SetupValues, WhereItGoes } from "./connector-setup-fields";
import { GroupHeader, PaneHeader } from "./pane-header";
import { SkillByHandTag } from "./skill-facts";
import { SkillInstructions } from "./skill-instructions";
import { useUnsavedForm } from "./unsaved-form";

type ReviewSkill = Review["skills"][number];
interface Connector { key: string; name: string; values: SetupValues; wanted: boolean }

const canBeAdded = (skill: ReviewSkill): boolean => skill.state !== "taken" && skill.state !== "unfit";
type ReviewConnector = Review["connectors"][number];
/** One they have stays as it is, but for a program this plugin brought: that one can come up to date. */
const canBeChosen = ({ have, brought }: ReviewConnector): boolean => have === null || brought?.kind === "program";
/** What stands under its name; null when it is new to them. */
const whatItIs = ({ have, brought }: ReviewConnector): string | null => {
	if (have === null) return null;
	if (brought?.kind === "program") return brought.changed ? WORDS.programChanged(have) : WORDS.programUpdates(have);
	return brought?.changed ? WORDS.addressChanged(have) : WORDS.have(have);
};
const hostOf = (url: string | undefined): string | null => { try { return url ? new URL(url).host : null; } catch { return null; } };

/** One skill of it: what it is for, its switch, and its whole text for whoever wants to read it first. */
function SkillLine({ skill, wanted, disabled, onWanted }: { skill: ReviewSkill; wanted: boolean; disabled: boolean; onWanted: (wanted: boolean) => void }) {
	const [open, setOpen] = useState(false);
	const why = skill.state === "unfit" ? skill.line : skill.state === "new" ? undefined : WORDS.state[skill.state];
	return (
		<div className="plugin-part">
			<div className="plugin-part-row">
				<button type="button" className="plugin-part-open" aria-expanded={open} aria-label={WORDS.read(skill.name)} disabled={!skill.body} onClick={() => setOpen(!open)}>
					<span className="disclosure-chevron" aria-hidden="true" />
					<span className="plugin-part-text">
						<span className="plugin-part-name">{skill.name}{skill.byHand && <SkillByHandTag />}</span>
						{skill.description && <span className="plugin-part-line">{skill.description}</span>}
						{why && <span className="plugin-part-line">{why}</span>}
						{skill.hidden > 0 && <span className="plugin-part-line plugin-part-warning">{WORDS.hidden}</span>}
					</span>
				</button>
				<input className="workspaces-tool-switch" type="checkbox" checked={wanted} disabled={disabled || !canBeAdded(skill)} aria-label={WORDS.addIt(skill.name)} onChange={(e) => onWanted(e.target.checked)} />
			</div>
			{open && (
				<div className="plugin-part-body">
					{skill.files > 1 && <p className="plugin-part-line">{WORDS.files(skill.files, skill.scripts)}</p>}
					<SkillInstructions body={skill.body} foldable />
				</div>
			)}
		</div>
	);
}

/**
 * The look before a plugin is added: each of its skills with its text, each connector with where it goes and what it
 * needs, and what of it stays behind. A switch says what is wanted; a connector new to the person starts switched off,
 * so nothing outside is reached that they didn't pick.
 */
export function PluginReview({ token, name, back, onAdded, onCancel }: { token: string; name: string; back?: ReactNode; onAdded: (added: PluginAddedAnswer, /** It was there before. */ again: boolean) => void; onCancel: () => void }) {
	const [review, setReview] = useState<Review | null>(null);
	const [skills, setSkills] = useState<ReadonlySet<string>>(new Set());
	const [connectors, setConnectors] = useState<readonly Connector[]>([]);
	const [marked, setMarked] = useState(false);
	const [saving, setSaving] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const root = useRef<HTMLDivElement>(null);
	const toRoom = useContext(AddsToRoomContext);
	useUnsavedForm("connector", connectors.some((one) => Object.values(one.values).some((value) => value.trim() !== "")));

	useEffect(() => {
		let gone = false;
		const pane = root.current?.closest(".settings-dialog-pane");
		if (pane) pane.scrollTop = 0;
		void lookAtPlugin(token, name).then((read) => {
			if (gone) return;
			setReview(read);
			setSkills(new Set(read.skills.filter((skill) => canBeAdded(skill) && skill.state !== "changed").map((skill) => skill.path)));
			setConnectors(read.connectors.map((one) => ({ key: one.key, name: one.setup.name, values: {}, wanted: one.have !== null && canBeChosen(one) && missingField(one.setup, {}) === null })));
		}, (e: Error) => { if (!gone) setError(e.message); });
		return () => { gone = true; };
	}, [token, name]);

	const setupOf = (key: string) => review!.connectors.find((one) => one.key === key)!.setup;
	const wanted = connectors.filter((one) => one.wanted);
	const change = (key: string, to: Partial<Connector>) => { setError(null); setConnectors((all) => all.map((one) => (one.key === key ? { ...one, ...to } : one))); };

	async function add() {
		if (wanted.some((one) => missingField(setupOf(one.key), one.values) !== null)) {
			setMarked(true);
			requestAnimationFrame(() => root.current?.querySelector<HTMLElement>("[data-needed]")?.focus());
			return;
		}
		setSaving(true);
		setError(null);
		try {
			onAdded(await addPlugin(token, name, { skills: [...skills], seen: Object.fromEntries(review!.skills.flatMap((skill) => (skill.seen ? [[skill.path, skill.seen]] : []))), connectors: wanted.map((one) => ({ key: one.key, name: one.name, values: one.values })) }), review?.added != null);
		} catch (e) {
			setError((e as Error).message);
			setSaving(false);
		}
	}

	const facts = review ? [review.version && WORDS.version(review.version), review.author && WORDS.by(review.author)].filter(Boolean).join(", ") : "";
	const hosts = [...new Set(wanted.map((one) => hostOf(setupOf(one.key).url)).filter((host): host is string => host !== null))];
	const programs = wanted.filter((one) => setupOf(one.key).command).length;
	const leftOut = review && WORDS.leftOut(review.leftOut);
	return (
		<div className="skill-review plugin-review" ref={root}>
			<PaneHeader back={back} title={review?.title ?? name} beside={facts || undefined} />
			{!review && !error && <p className="cli-note loads-late" role="status">{WORDS.loading}</p>}
			{review && (
				<>
					{review.description && <p className="skill-review-lead">{review.description}</p>}
					<p className="skill-review-lead">{review.added ? WORDS.newer(review.version, review.added.version, /^file /.test(review.source)) : toRoom ? WORDS.leadInRoom(toRoom.room) : WORDS.lead}</p>
					{review.skills.length > 0 && (
						<div className="settings-group">
							<GroupHeader kicker={WORDS.skills} />
							<div className="settings-rows plugin-parts">
								{review.skills.map((skill) => <SkillLine key={`${skill.kind} ${skill.path}`} skill={skill} wanted={skills.has(skill.path)} disabled={saving} onWanted={(on) => setSkills((now) => { const next = new Set(now); if (on) next.add(skill.path); else next.delete(skill.path); return next; })} />)}
							</div>
						</div>
					)}
					{review.connectors.length > 0 && (
						<div className="settings-group">
							<GroupHeader kicker={WORDS.connectors} />
							<div className="settings-rows plugin-parts">
								{review.connectors.map((seen) => {
									const { key, setup, have, brought } = seen, line = whatItIs(seen);
									const one = connectors.find((each) => each.key === key)!;
									// What the person filled in before stays, so it isn't asked again.
									const fields = setup.fields.filter((field) => !field.kept);
									return (
										<div className="plugin-part" key={key}>
											<div className="plugin-part-row">
												<span className="plugin-part-text">
													<span className="plugin-part-name">{setup.name}</span>
													{line !== null && <span className="plugin-part-line">{line}</span>}
													{(have === null || brought?.kind === "program" || brought?.changed) && <WhereItGoes setup={setup} values={one.values} />}
												</span>
												<input className="workspaces-tool-switch" type="checkbox" checked={one.wanted} disabled={saving || !canBeChosen(seen)} aria-label={WORDS.addIt(setup.name)} onChange={(e) => change(key, { wanted: e.target.checked })} />
											</div>
											{one.wanted && fields.length > 0 && (
												<div className="plugin-part-body connector-form">
													{have === null && (
														<label className="connector-form-field">
															<span>{CONNECTOR_WORDS.form.name}</span>
															<input type="text" value={one.name} maxLength={MAX_CONNECTOR_NAME_LENGTH} onChange={(e) => change(key, { name: e.target.value })} />
														</label>
													)}
													<SetupFields fields={fields} values={one.values} marked={marked} onChange={(find, value) => change(key, { values: { ...one.values, [find]: value } })} />
												</div>
											)}
										</div>
									);
								})}
							</div>
						</div>
					)}
					<div className="plugin-trust">
						{leftOut && <p className="cli-note">{leftOut}</p>}
						{skills.size > 0 && <p className="cli-note">{WORDS.trustSkills}{review.skills.some((skill) => skill.scripts && skills.has(skill.path)) ? ` ${WORDS.trustScripts}` : ""}</p>}
						{hosts.length > 0 && <p className="cli-note">{CONNECTOR_WORDS.form.trustWeb(hosts.join(", "))}</p>}
						{programs > 0 && <p className="cli-note">{programs > 1 || wanted.length > 1 ? CONNECTOR_WORDS.setup.trustPrograms : CONNECTOR_WORDS.form.trustProgram} {programs > 1 ? WORDS.startInRooms : WORDS.startsInRooms}</p>}
					</div>
				</>
			)}
			{error && <div className="checkpoint-proposal-error skill-review-error skill-message skill-message-failed" role="alert">{error}</div>}
			<div className="skill-review-actions">
				<button type="button" className="rs-btn rs-btn-quiet" disabled={saving} onClick={onCancel}>{WORDS.cancel}</button>
				{review && <button type="button" className="rs-btn rs-btn-primary" disabled={saving || skills.size + wanted.length === 0} onClick={() => void add()}>{review.added && !toRoom ? (saving ? WORDS.updating : WORDS.update) : saving ? WORDS.adding : toRoom ? ADD_TO_THIS_ROOM : WORDS.add}</button>}
			</div>
		</div>
	);
}
