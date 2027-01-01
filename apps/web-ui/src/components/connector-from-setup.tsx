import { type DragEvent, type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import type { ConnectorFileReview } from "../../../web-server/src/connector-file";
import { connectorDisplayName, MAX_CONNECTOR_NAME_LENGTH } from "../../../web-server/src/connector-form";
import { type ConnectorSetup, filledSetup, missingField, readConnectorSetup, SETUP_LINES } from "../../../web-server/src/connector-setup";
import { CONNECTOR_WORDS } from "../connector-rows";
import { quoted } from "../plugin-words";
import { addConnectorFile, addMcpServer, closeConnectorFile, McpRequestError, openConnectorFile } from "../mcp-api";
import { SetupFields, type SetupValues, WhereItGoes } from "./connector-setup-fields";
import { PaneBack, PaneHeader } from "./pane-header";
import { useUnsavedForm } from "./unsaved-form";

const FORM = CONNECTOR_WORDS.form;
const WORDS = CONNECTOR_WORDS.setup;

/** A connector read from the paste, as the person has it now. */
interface Found { setup: ConnectorSetup; name: string; values: SetupValues; wanted: boolean; error: string | null }
/** A reading starts afresh with the words it was read from; what was typed for one that is still there stays. */
const foundIn = (read: readonly ConnectorSetup[], before: readonly Found[]): Found[] => read.map((setup) => {
	const same = before.find((one) => one.setup.url === setup.url && one.setup.command === setup.command && one.setup.name === setup.name);
	return same ? { ...same, setup } : { setup, name: setup.name, values: {}, wanted: true, error: null };
});

const hostOf = (url: string): string | null => {
	try {
		return new URL(url).host || null;
	} catch {
		return null;
	}
};

/** The settings a block brings with it already filled: there to see and to change, folded, as most people leave them. */
function GivenSettings({ setup, onChange }: { setup: ConnectorSetup; onChange: (setup: ConnectorSetup) => void }) {
	const [open, setOpen] = useState(false);
	const asked = (value: string) => setup.fields.some((field) => value.includes(field.find));
	const rows = (["env", "headers"] as const).flatMap((kind) => Object.entries(setup[kind] ?? {}).filter(([, value]) => !asked(value)).map(([name, value]) => ({ kind, name, value })));
	if (rows.length === 0) return null;
	return (
		<>
			<button type="button" className="connector-oauth-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
				<span className="disclosure-chevron" aria-hidden="true" />
				{WORDS.given(rows.length)}
			</button>
			{open && (
				<div className="connector-oauth-fields">
					{rows.map(({ kind, name, value }) => (
						<label className="connector-form-field" key={`${kind} ${name}`}>
							<span>{name}</span>
							<input type="text" value={value} spellCheck={false} onChange={(e) => onChange({ ...setup, [kind]: { ...setup[kind], [name]: e.target.value } })} />
						</label>
					))}
				</div>
			)}
		</>
	);
}

/**
 * Adding from what a connector's help page says: whatever it shows is pasted as it is, or its file is opened. What was
 * found is shown before anything happens: its name, where it goes or what runs, and a field for each thing only the
 * person has. `onAdded` gets every connector that was added, once all are.
 */
export function ConnectorFromSetup({ onAdded, onCancel }: { onAdded: (added: ReadonlyArray<{ name: string; typed: string }>) => void; onCancel: () => void }) {
	const [text, setText] = useState("");
	const [found, setFound] = useState<Found[]>([]);
	const [file, setFile] = useState<{ review: ConnectorFileReview; name: string; values: SetupValues } | null>(null);
	const [opening, setOpening] = useState(false);
	const [saving, setSaving] = useState(false);
	const [marked, setMarked] = useState(false);
	const [over, setOver] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const blockRef = useRef<HTMLDivElement>(null);
	const textRef = useRef<HTMLTextAreaElement>(null);
	const pickRef = useRef<HTMLInputElement>(null);
	const read = useMemo(() => readConnectorSetup(text), [text]);
	// Added already when a later one of the same paste failed: they are told once all are.
	const done = useRef<Array<{ name: string; typed: string }>>([]);
	const openToken = useRef<string | null>(null);
	useUnsavedForm("connector", text.trim() !== "" || file !== null);

	useEffect(() => {
		const pane = blockRef.current?.closest(".settings-dialog-pane");
		if (pane) pane.scrollTop = 0;
		else blockRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
		textRef.current?.focus({ preventScroll: true });
		// A file left open is put away with the page.
		return () => { if (openToken.current) void closeConnectorFile(openToken.current).catch(() => {}); };
	}, []);

	function write(value: string) {
		setText(value);
		setError(null);
		setMarked(false);
		const now = readConnectorSetup(value);
		setFound((before) => ("connectors" in now ? foundIn(now.connectors, before) : []));
	}

	async function open(picked: File | null | undefined) {
		if (!picked) return;
		setError(null);
		// A settings file is the same words as a paste.
		if (!/\.(?:mcpb|dxt|zip)$/i.test(picked.name) && picked.size < 1_000_000) {
			write(await picked.text());
			textRef.current?.focus();
			return;
		}
		setOpening(true);
		try {
			const review = await openConnectorFile(picked);
			openToken.current = review.token;
			setMarked(false);
			setFile({ review, name: review.name, values: {} });
		} catch (e) {
			setError((e as Error).message);
		} finally {
			setOpening(false);
		}
	}

	function putAway() {
		if (openToken.current) void closeConnectorFile(openToken.current).catch(() => {});
		openToken.current = null;
		setFile(null);
		setError(null);
		setMarked(false);
	}

	/** Shows what is still needed and goes to the first of it. */
	function stillNeeds(): boolean {
		const needs = file ? missingField(file.review, file.values) !== null || !file.name.trim() : found.some((one) => one.wanted && (missingField(one.setup, one.values) !== null || !one.name.trim()));
		if (!needs) return false;
		setMarked(true);
		requestAnimationFrame(() => blockRef.current?.querySelector<HTMLElement>("[data-needed]")?.focus());
		return true;
	}

	async function add() {
		if (stillNeeds()) return;
		setSaving(true);
		setError(null);
		try {
			if (file) {
				const added = await addConnectorFile(file.review.token, file.name, file.values);
				openToken.current = null;
				onAdded([{ name: added.name, typed: file.name }]);
				return;
			}
			const failed: Found[] = [];
			for (const one of found.filter((each) => each.wanted)) {
				try {
					const { url, headers, oauth, command, args, env, cwd } = filledSetup(one.setup, one.values);
					const added = await addMcpServer(url ? { name: one.name, url, headers, oauth } : { name: one.name, command, args, env, cwd });
					done.current.push({ name: added.name, typed: one.name });
				} catch (e) {
					failed.push({ ...one, error: (e as Error).message });
				}
			}
			if (failed.length === 0) onAdded(done.current);
			// What was added is no longer here to add twice.
			else setFound(failed);
		} catch (e) {
			if (file && e instanceof McpRequestError && e.token) {
				openToken.current = e.token;
				setFile({ ...file, review: { ...file.review, token: e.token } });
			}
			setError((e as Error).message);
		} finally {
			setSaving(false);
		}
	}

	const change = (at: number, to: Partial<Found>) => setFound((all) => all.map((one, index) => (index === at ? { ...one, ...to, error: null } : one)));
	const nameField = (name: string, onName: (name: string) => void): ReactNode => (
		<label className="connector-form-field">
			<span>{FORM.name}</span>
			<input type="text" value={name} maxLength={MAX_CONNECTOR_NAME_LENGTH} data-needed={(marked && !connectorDisplayName(name)) || undefined} aria-invalid={(marked && !connectorDisplayName(name)) || undefined} onChange={(e) => onName(e.target.value)} />
		</label>
	);
	const wanted = found.filter((one) => one.wanted);
	const hosts = [...new Set(wanted.map((one) => one.setup.url && hostOf(one.setup.url)).filter((host): host is string => Boolean(host)))];
	const programs = file !== null || wanted.some((one) => one.setup.command);
	const several = found.length > 1;
	const startsPrograms = file ? 1 : wanted.filter((one) => one.setup.command).length;
	const partly = done.current.length > 0;
	const cancel = () => (done.current.length > 0 ? onAdded(done.current) : onCancel());
	const drag = (event: DragEvent) => { if (!file && event.dataTransfer.types.includes("Files")) { event.preventDefault(); setOver(true); } };

	return (
		<div className="ai-setup-block connector-custom-form connector-setup" data-over={over || undefined} aria-label={WORDS.title} ref={blockRef} onDragOver={drag} onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false); }} onDrop={(e) => {
			if (!e.dataTransfer.files.length) return;
			e.preventDefault();
			setOver(false);
			if (!file) void open(e.dataTransfer.files[0]);
		}}>
			<PaneHeader back={<PaneBack className="connector-page-back" aria-label={CONNECTOR_WORDS.details.backName} disabled={saving} onClick={cancel} />} title={WORDS.title} />
			<div className="connector-form">
				{file ? (
					<>
						<div className="connector-setup-file">
							<p className="connector-setup-file-name">{file.review.name}</p>
							<p className="connector-setup-file-line">{[file.review.version && WORDS.version(file.review.version), file.review.author && WORDS.by(file.review.author)].filter(Boolean).join(", ")}</p>
							{file.review.description && <p>{file.review.description}</p>}
							{!file.review.elsewhere && (file.review.runs === "python" || file.review.runs === "uv") ? <p className="connector-setup-file-line">{WORDS.needs[file.review.runs]}</p> : null}
							{file.review.elsewhere && <p className="connector-setup-file-line">{WORDS.elsewhere}</p>}
							<button type="button" className="connector-text-btn" disabled={saving} onClick={putAway}>{WORDS.otherFile}</button>
						</div>
						<WhereItGoes setup={{ ...file.review.starts, fields: file.review.fields }} values={file.values} />
						{nameField(file.name, (name) => setFile({ ...file, name }))}
						<SetupFields fields={file.review.fields} values={file.values} marked={marked} onChange={(find, value) => setFile({ ...file, values: { ...file.values, [find]: value } })} />
					</>
				) : (
					<>
						<div className="connector-form-field">
							<label className="connector-setup-paste">
								<span>{WORDS.paste}</span>
								<textarea ref={textRef} className="connector-command-input" value={text} rows={several ? 5 : 7} spellCheck={false} placeholder={WORDS.pasteExample} onChange={(e) => write(e.target.value)} />
							</label>
							<span className="connector-form-hint">{WORDS.pasteHint}</span>
							<button type="button" className="rs-btn rs-btn-sm" disabled={opening || saving} onClick={() => pickRef.current?.click()}>{opening ? WORDS.opening : WORDS.openFile}</button>
							<input ref={pickRef} type="file" className="skill-upload-input" accept=".mcpb,.dxt,.zip,.json,.jsonc,.toml,.txt,.md" tabIndex={-1} aria-label={WORDS.openFile} onChange={(e) => { const picked = e.target.files?.[0]; e.target.value = ""; void open(picked); }} />
						</div>
						{"error" in read && read.error === "unreadable" && <p className="cli-note connector-form-line" role="status">{SETUP_LINES.unreadable}</p>}
						{partly && <p className="connector-form-sub" role="status">{WORDS.partAdded(quoted(done.current.map((one) => one.typed)), found.length)}</p>}
						{several && !partly && <p className="connector-form-sub" role="status">{WORDS.found(found.length)}</p>}
						{found.map((one, at) => (
							<div className="connector-setup-one" role="group" aria-label={one.name} key={at}>
								{several && (
									<label className="connector-setup-switch">
										<span className="connector-setup-file-name">{one.setup.name}</span>
										<input className="workspaces-tool-switch" type="checkbox" checked={one.wanted} aria-label={WORDS.addThis(one.setup.name)} onChange={(e) => change(at, { wanted: e.target.checked })} />
									</label>
								)}
								<WhereItGoes setup={one.setup} values={one.values} />
								{one.wanted && (
									<>
										{nameField(one.name, (name) => change(at, { name }))}
										<SetupFields fields={one.setup.fields} values={one.values} marked={marked} onChange={(find, value) => change(at, { values: { ...one.values, [find]: value } })} />
										<GivenSettings setup={one.setup} onChange={(setup) => change(at, { setup })} />
										{one.error && <div className="checkpoint-proposal-error" role="alert">{one.error}</div>}
									</>
								)}
							</div>
						))}
					</>
				)}
				{hosts.length > 0 && <p className="cli-note connector-form-line connector-form-warning">{FORM.trustWeb(hosts.join(", "))}</p>}
				{programs && <p className="cli-note connector-form-line connector-form-warning">{wanted.length > 1 ? WORDS.trustPrograms : FORM.trustProgram}</p>}
				{programs && <p className="cli-note connector-form-line">{startsPrograms > 1 ? WORDS.programsChecked : wanted.length > 1 ? WORDS.programChecked : FORM.programChecked}</p>}
				{error && <div className="checkpoint-proposal-error" role="alert">{error}</div>}
				<div className="settings-form-foot">
					<button type="button" className="rs-btn rs-btn-primary" disabled={saving || opening || (!file && wanted.length === 0)} onClick={() => void add()}>{saving ? FORM.adding : !file && wanted.length > 1 ? WORDS.addSeveral(wanted.length) : FORM.add}</button>
					<button type="button" className="rs-btn rs-btn-quiet" disabled={saving} onClick={cancel}>{partly ? WORDS.finish : FORM.cancel}</button>
				</div>
			</div>
		</div>
	);
}
