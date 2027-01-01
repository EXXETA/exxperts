import { useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { fetchJson } from "../api";
import { rememberLastUserName } from "../known-user-name";
import { personInNotes } from "../notes-to-you-here";
import { useKeptState } from "./kept-state";
import { PaneHeader } from "./pane-header";
import { said, t } from "../words";

type YourName = { name: string; calledBy: string };
type Answer = { yourName: YourName | null };

/**
 * Settings, Your name: what every room calls the person. The name a room was
 * made with stays in its text; the one chosen here outranks it from the
 * room's next message on, and its notes about the person take it at once.
 */
export function YourNameSection() {
	const [last, setSaved] = useKeptState<{ is: YourName | null } | null>("your-name", null);
	const saved = last?.is ?? null;
	const [state, setState] = useState<"loading" | "ready" | "unread">(last ? "ready" : "loading");
	const [draft, setDraft] = useState<string | null>(null);
	const [saving, setSaving] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [announced, setAnnounced] = useState(false);
	const change = useRef<HTMLButtonElement>(null);
	const closed = useRef(false);
	const errorId = useId();

	function read(): void {
		if (!last) setState("loading");
		fetchJson<Answer>("/api/your-name").then(({ yourName }) => { setSaved({ is: yourName }); setState("ready"); }, () => setState("unread"));
	}
	useEffect(read, []);

	function close(): void {
		closed.current = true;
		setDraft(null);
		setError(null);
	}
	// The field goes, so the focus returns to the button it came from: as the button is drawn, for a frame may come before it.
	useLayoutEffect(() => {
		if (draft !== null || !closed.current) return;
		closed.current = false;
		change.current?.focus();
	}, [draft]);

	async function save(event: FormEvent): Promise<void> {
		event.preventDefault();
		if (saving || draft === null) return;
		if (draft.trim() === saved?.name) return close();
		setSaving(true);
		setError(null);
		try {
			const { yourName } = await fetchJson<Answer>("/api/your-name", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: draft }) });
			if (yourName) rememberLastUserName(yourName.name);
			personInNotes(yourName);
			setSaved({ is: yourName });
			setAnnounced(true);
			close();
		} catch (failure) {
			setError(said((failure as Error).message) || t("Your name wasn't saved. Try again."));
		} finally {
			setSaving(false);
		}
	}

	const line = state === "unread" ? t("It couldn't be read. Rooms still use the name they know.")
		: state === "loading" ? null
		: !saved ? t("So rooms know what to call you.")
		: !announced ? null
		: `${t("Every room calls you {name} from its next answer.", { name: saved.calledBy })} ${t("Notes about you change with it.")}`;
	return (
		<div className="landing ai-setup-page your-name">
			<PaneHeader title={t("Your name")} />
			<div className="settings-rows">
				{draft !== null ? (
					<form className="settings-row your-name-form" onSubmit={(event) => void save(event)} onKeyDown={(event) => { if (event.key === "Escape" && !saving) { event.stopPropagation(); close(); } }}>
						<input type="text" aria-label={t("Your name")} autoComplete="name" autoFocus maxLength={80} value={draft} readOnly={saving} aria-invalid={error ? true : undefined} aria-describedby={error ? errorId : undefined} onChange={(event) => { setDraft(event.target.value); setError(null); }} />
						<button type="submit" className="rs-btn rs-btn-primary" disabled={saving || draft.trim() === ""}>{saving ? t("Saving…") : t("Save")}</button>
						<button type="button" className="rs-btn" disabled={saving} onClick={close}>{t("Cancel")}</button>
						{error && <p id={errorId} className="your-name-error" role="alert">{error}</p>}
					</form>
				) : (
					<div className="settings-row">
						<div className="settings-row-main">
							<span className="settings-row-label">{t("Your name")}</span>
							<span className="settings-row-sub" role="status">{line}</span>
						</div>
						{saved && <span className="your-name-now">{saved.name}</span>}
						{state === "unread"
							? <button type="button" className="rs-btn" onClick={read}>{t("Try again")}</button>
							: <button ref={change} type="button" className="rs-btn" aria-label={saved ? t("Change your name") : t("Add your name")} disabled={state === "loading"} onClick={() => { setAnnounced(false); setDraft(saved?.name ?? ""); }}>{saved ? t("Change") : t("Add")}</button>}
					</div>
				)}
			</div>
		</div>
	);
}
