import { type ReactNode, useId, useRef, useState } from "react";
import type { ConnectorSetup, SetupField } from "../../../web-server/src/connector-setup";
import { shownSetup } from "../../../web-server/src/connector-shown";
import { CONNECTOR_WORDS } from "../connector-rows";
import { chooseSystemFolder } from "../persistent-room-workspace-api";
import { NEEDED_FIELD_LINE } from "./settings-dialog";

const WORDS = CONNECTOR_WORDS.setup;

export type SetupValues = Readonly<Record<string, string>>;
export const valueOf = (field: SetupField, values: SetupValues): string => values[field.find] ?? field.value ?? "";

/** What a connector asks the person for, each as the field its kind calls for. `marked` shows the ones still needed. */
export function SetupFields({ fields, values, marked, onChange }: { fields: readonly SetupField[]; values: SetupValues; marked: boolean; onChange: (find: string, value: string) => void }) {
	return <>{fields.map((field) => <OneField key={field.find} field={field} value={valueOf(field, values)} marked={marked} onChange={(value) => onChange(field.find, value)} />)}</>;
}

function OneField({ field, value, marked, onChange }: { field: SetupField; value: string; marked: boolean; onChange: (value: string) => void }) {
	const id = useId();
	const input = useRef<HTMLInputElement & HTMLTextAreaElement>(null);
	const [choosing, setChoosing] = useState(false);
	const needs = marked && !field.optional && !value.trim();
	const label = field.optional && field.kind !== "yes-no" ? WORDS.optional(field.label) : field.label;
	const hint = field.many ? [field.hint, WORDS.oneEach].filter(Boolean).join(" ") : field.hint;
	const props = { id, ref: input, value, "aria-invalid": needs || undefined, "aria-describedby": [needs && `${id}-needed`, hint && `${id}-hint`].filter(Boolean).join(" ") || undefined, "data-needed": needs || undefined, spellCheck: false, autoComplete: "off" } as const;

	if (field.kind === "yes-no") return (
		<label className="connector-setup-switch">
			<span className="connector-form-field"><span>{label}</span>{hint && <span className="connector-form-hint" id={`${id}-hint`}>{hint}</span>}</span>
			<input className="workspaces-tool-switch" type="checkbox" checked={value === "true"} aria-describedby={hint ? `${id}-hint` : undefined} onChange={(e) => onChange(String(e.target.checked))} />
		</label>
	);
	async function choose() {
		setChoosing(true);
		try {
			const chosen = await chooseSystemFolder();
			if (!chosen.cancelled) onChange(field.many && value.trim() ? `${value.trimEnd()}\n${chosen.path}` : chosen.path);
		} catch {
			// No folder window on this computer: the path is typed.
			input.current?.focus();
		} finally {
			setChoosing(false);
		}
	}
	return (
		<div className="connector-form-field">
			{/* The first child is the label's own, as in every form of this look. */}
			<span><label htmlFor={id}>{label}</label></span>
			{/* What came with the setup is no secret of the person's: they can read what they are about to add. */}
			{field.many
				? <textarea {...props} rows={Math.min(5, Math.max(2, value.split("\n").length))} onChange={(e) => onChange(e.target.value)} />
				: <input {...props} type={field.secret && !field.value ? "password" : field.kind === "number" ? "number" : "text"} min={field.min} max={field.max} onChange={(e) => onChange(e.target.value)} />}
			{needs && <span id={`${id}-needed`} className="settings-needed-line">{NEEDED_FIELD_LINE}</span>}
			{hint && <span className="connector-form-hint" id={`${id}-hint`}>{hint}</span>}
			{field.kind === "folder" && <button type="button" className="rs-btn rs-btn-sm" disabled={choosing} onClick={() => void choose()}>{choosing ? WORDS.choosing : WORDS.chooseFolder}</button>}
		</div>
	);
}

/** Where a connector goes or what it starts, whole (connector-shown.ts): each setting and header, and its folder. */
export function WhereItGoes({ setup, values = {} }: { setup: Partial<ConnectorSetup>; values?: SetupValues }): ReactNode {
	// A value that came along stands beside its label until the person writes their own.
	const { line, settings, folder } = shownSetup({ ...setup, fields: setup.fields?.map((field) => (values[field.find] === undefined ? field : { ...field, value: undefined })) });
	return (
		<dl className="connector-setup-where">
			<div><dt>{setup.url ? WORDS.goesTo : WORDS.runs}</dt><dd><code dir="ltr">{line}</code></dd></div>
			{settings.length > 0 && <div><dt>{setup.url ? WORDS.sends : WORDS.withSettings}</dt><dd>{settings.map((one) => <code dir="ltr" key={one}>{one}</code>)}</dd></div>}
			{folder !== null && <div><dt>{WORDS.startsIn}</dt><dd><code dir="ltr">{folder}</code></dd></div>}
		</dl>
	);
}
