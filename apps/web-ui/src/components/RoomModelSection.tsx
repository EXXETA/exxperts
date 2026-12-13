import { useEffect, useState } from "react";
import { credentialGoneWhy, credentialGoneWords, modelCredentialWords, providerCredentialClause, sharedCredentialState } from "../../../web-server/src/model-not-offered";
import { providerAccountName } from "../../../web-server/src/model-not-on-account";
import { modelDisplayName, modelOnProvider } from "../model-names";
import { sharedServerRole, useRemoteClientContext } from "../remote-client-context";
import { CHAT_MODEL_ANSWERS_LINE, CHAT_MODEL_STARTS_LINE, MEMORY_MODEL_RUNS_LINE, ONE_MODEL_LINE, rememberGone } from "../memory-surface-copy";
import { fetchRoomModelProviders, keyRefusalGone, keyRefusalMarks, putRoomModels, type KeyRefusal } from "../room-models-api";
import type { PersistentAgentStatus, RoomModelLock, RoomModelLockView, RoomModelProviderView, RoomModelRowView, RoomModelsView, RoomModelTask } from "../types";
import { offersCredentialButton } from "./model-notice";
import { PaneHeader } from "./pane-header";
import { useSettingsLookNext } from "../settings-look";
import { RoomModelPicker, useKeyRefusals } from "./room-model-picker";
import { roomModelsDamagedSentence, useRoomReadOnly } from "../room-read-only";
import { roomModelsDamagedLine } from "../../../web-server/src/model-not-offered";

// Room settings, Model: what this room talks with, and on a shared server what
// does its memory work (the desktop has one model, and one row). A row the room
// has not set inherits the default for new rooms and says so; a row is set by picking, and the picker marks each
// provider's recommended model. "Default (<model>)" first in the list clears
// the room's own pick, so the row follows the default again. A model that cannot run (its provider signed
// out, or no longer offered), the room's own or the default, stays on the
// picker with the reason under it, and the room waits: nothing runs in its
// place until it is ready again or another is picked. A model whose provider
// refused the saved key at the last call (or found its sign-in gone) gets an
// amber line under its row, with the way to AI setup when the caller can open
// it, and is muted in the picker. A conversation pick is the default for new
// conversations; an open one changes its own model in the message box. A room
// whose model choices can't be read has no model on either row and one notice
// above them: on a shared server a pick is held here until both rows are chosen,
// then both are saved at once, since one row alone would send the other to the
// default. The desktop's one pick is saved at once.

const MODEL_PANE_LINE = "What this room talks with, and what does its memory work.";
const CONVERSATION_SUB = "Default for new conversations.";
/** A Memory model too small for this room's memory, greyed out in the picker (drafts). */
const TOO_SMALL_REASON = "Too small for this room's memory";
const TOO_SMALL_LINE = "A Memory model must read all of this room's memory at once. To use a smaller one, lower the memory budget in Memory.";

function lockOf(view: { provider: string; model: string } | null | undefined): RoomModelLock | null {
	return view ? { provider: view.provider, model: view.model } : null;
}

function lockName(lock: RoomModelLockView): string {
	return modelDisplayName({ model: lock.model, modelLabel: lock.label, provider: lock.provider }) || lock.name;
}

/** Why the row's model cannot run, in the pane's words. `shared` on a shared server, where nobody signs in and only the admin changes the AI setup. */
export function unavailableSentence(row: RoomModelRowView, task: RoomModelTask, shared: boolean): string | null {
	if (!row.chosen || !row.reason || row.effective) return null;
	const named = modelOnProvider(lockName(row.chosen), row.chosen.providerLabel);
	const gone = row.keyGone ? "key-missing" : "signed-out";
	const another = task === "memory" ? "Memory model" : "model";
	if (row.reason === "signed-out" && shared) return `${row.source === "default" ? `The default, ${named},` : named} ${sharedCredentialState(gone)}. This room waits until you choose another ${another}, or your admin adds one.`;
	const words = row.reason === "signed-out" ? modelCredentialWords(lockName(row.chosen), row.chosen.providerLabel, named, gone) : { subject: named, state: "is no longer offered" };
	const what = row.source === "default" ? `The default, ${words.subject},` : words.subject;
	return row.reason === "signed-out"
		? `${what} ${words.state}. This room waits until you ${credentialGoneWords(gone).again.toLowerCase()} or choose another model.`
		: `${what} is no longer offered. This room waits until you choose another ${another}.`;
}

/**
 * Room settings' line while the room's choices can't be read: what is left to
 * choose; who can, for someone whose role can't (`roomReadOnly`); the plain
 * line for a device that may only read settings.
 */
function damagedPaneLine(roomReadOnly: boolean, readOnly: boolean, oneModel: boolean, held: Partial<Record<RoomModelTask, RoomModelLock | null>>): string {
	if (roomReadOnly) return roomModelsDamagedSentence(false);
	if (readOnly) return roomModelsDamagedLine("room", false);
	if (oneModel) return `${roomModelsDamagedLine("room", false)} Choose the model again to save it.`;
	const left = "conversation" in held ? "Memory" : "memory" in held ? "Conversation" : null;
	return `${roomModelsDamagedLine("room", false)} ${left ? `Choose the ${left} model too to save both.` : "Choose both models again to save them."}`;
}

/**
 * The amber line under a row whose provider's last call was refused for the
 * saved credential, as the room's own notice words it: a refused key is the
 * service's ("Anthropic did not accept the saved key"). `button` is the way to
 * AI setup (Replace key, Sign in), null where this person has none there;
 * `role` is sharedServerRole's.
 */
function refusedLine(lock: RoomModelLockView, refusal: KeyRefusal, role: "member" | "admin" | null): { text: string; button: string | null } {
	const gone = keyRefusalGone(refusal);
	const button = offersCredentialButton(role, gone === "signed-out") ? credentialGoneWords(gone).button : null;
	const subject = (gone === "key-refused" || !button ? providerAccountName(lock.provider) : undefined) ?? lock.providerLabel;
	const cause = gone === "key-no-workspace" ? `${lockName(lock)} ${credentialGoneWhy(gone)}` : role && !button ? `${subject} ${sharedCredentialState(gone)}` : providerCredentialClause(subject, gone);
	return { text: `${cause}.${button ? "" : ` Choose another model${role === "member" ? ", or tell your admin" : ""}.`}`, button };
}

/**
 * onOpenAiSetup: opens Settings, AI setup at a provider's row; without it, a refused key's line offers no Replace key.
 */
export function RoomModelSection({ status, onRefresh, onOpenAiSetup }: { status: PersistentAgentStatus; onRefresh: () => void; onOpenAiSetup?: (providerId: string) => void }) {
	const remoteClient = useRemoteClientContext();
	const roomReadOnly = useRoomReadOnly();
	const readOnly = roomReadOnly || (remoteClient.remote && remoteClient.capability !== "full");
	const role = sharedServerRole(remoteClient);
	const oneModel = rememberGone(remoteClient);
	const [providers, setProviders] = useState<RoomModelProviderView[]>([]);
	// A failed read of the models to offer says why, with a way to ask again;
	// the pickers wait meanwhile, since an empty list would say no provider is signed in.
	const [providersError, setProvidersError] = useState<string | null>(null);
	const [providersAsk, setProvidersAsk] = useState(0);
	// Read again each time a picker opens, and when the person comes back to
	// this window: a key replaced in another one clears the line under its row
	// with nothing reopened.
	const { refusals, refresh: refreshRefusals } = useKeyRefusals();
	useEffect(() => {
		const recheck = () => { if (document.visibilityState === "visible") refreshRefusals(); };
		window.addEventListener("focus", recheck);
		document.addEventListener("visibilitychange", recheck);
		return () => {
			window.removeEventListener("focus", recheck);
			document.removeEventListener("visibilitychange", recheck);
		};
	}, [refreshRefusals]);
	// "Choose another" opens its row's picker.
	const [chooseAsk, setChooseAsk] = useState<Record<RoomModelTask, number>>({ conversation: 0, memory: 0 });
	const [models, setModels] = useState<RoomModelsView | null>(status.models ?? null);
	const [saving, setSaving] = useState<RoomModelTask | null>(null);
	const [error, setError] = useState<string | null>(null);
	const damaged = models?.conversation.reason === "damaged" || models?.memory.reason === "damaged";
	// The rows picked while the room's choices can't be read, until the other is picked too.
	const [held, setHeld] = useState<Partial<Record<RoomModelTask, RoomModelLock | null>>>({});
	useEffect(() => { if (!damaged) setHeld({}); }, [damaged, status.id]);

	useEffect(() => {
		let cancelled = false;
		fetchRoomModelProviders().then((list) => {
			if (cancelled) return;
			setProviders(list);
			setProvidersError(null);
		}, (e) => { if (!cancelled) setProvidersError((e as Error).message); });
		return () => { cancelled = true; };
	}, [providersAsk]);
	useEffect(() => {
		if (status.models) setModels(status.models);
	}, [status.models]);

	async function save(task: RoomModelTask, lock: RoomModelLock | null) {
		const patch = damaged ? { ...held, [task]: lock } : { [task]: lock };
		if (damaged && !oneModel && !("conversation" in patch && "memory" in patch)) {
			setHeld(patch);
			return;
		}
		setSaving(task);
		setError(null);
		try {
			const next = await putRoomModels(status.id, patch);
			setHeld({});
			setModels(next);
			onRefresh();
		} catch (e) {
			setError((e as Error).message);
		} finally {
			setSaving(null);
		}
	}

	const marks = keyRefusalMarks(refusals);
	const lookNext = useSettingsLookNext();

	function row(task: RoomModelTask, label: string, sub: string, spoken = `${label} model`) {
		const view = models?.[task];
		const stored = lockOf(view?.stored);
		const fallback = view?.default ?? null;
		// A room whose choices can't be read shows the row's held pick, or none: never the default it would fall to.
		const heldHere = damaged && task in held;
		const inherited = damaged ? heldHere && held[task] === null : !stored;
		const unavailable = view ? unavailableSentence(view, task, role !== null) : null;
		// The model the row is set to, even while it waits: never another.
		const shownView = (unavailable ? view?.chosen : view?.stored ?? view?.effective) ?? null;
		const shown = damaged ? (heldHere ? held[task] ?? lockOf(fallback) : null) : lockOf(shownView);
		const tooSmall = new Map((view?.tooSmall ?? []).map((lock) => [`${lock.provider}/${lock.model}`, TOO_SMALL_REASON]));
		const refusal = shownView && !unavailable ? refusals.get(shownView.provider) : undefined;
		const refused = shownView && refusal ? refusedLine(shownView, refusal, role) : null;
		return (
			<div className="settings-row room-model-row">
				<div className="settings-row-main">
					<span className="settings-row-label">{label}</span>
					<span className={`settings-row-sub${unavailable ? " room-model-unavailable" : ""}`}>{unavailable ?? sub}</span>
				</div>
				<div className="settings-row-value">
					<RoomModelPicker
						providers={providers}
						task={task}
						value={shown}
						inherited={inherited}
						disabled={readOnly || saving !== null || !models || providersError !== null}
						ariaLabel={spoken}
						unpickable={tooSmall}
						unpickableLine={TOO_SMALL_LINE}
						providerMarks={marks}
						defaultChoice={fallback ? { name: lockName(fallback), provider: fallback.provider, reason: tooSmall.get(`${fallback.provider}/${fallback.model}`), mark: marks.get(fallback.provider), onPick: () => void save(task, null) } : undefined}
						openRequest={chooseAsk[task]}
						onOpen={refreshRefusals}
						onPick={(lock) => void save(task, lock)}
					/>
				</div>
				{/* Under the whole row, so on a phone it follows the model button it is about. */}
				{refused && shownView && (
					<div className="room-model-refused" role="status">
						<span>{refused.text}</span>
						{!readOnly && (
							<span className="room-model-refused-actions">
								{refused.button && onOpenAiSetup && <button type="button" className="rs-btn" onClick={() => onOpenAiSetup(shownView.provider)}>{refused.button}</button>}
								<button type="button" className="rs-btn" disabled={saving !== null || !models || providersError !== null} onClick={() => setChooseAsk((ask) => ({ ...ask, [task]: ask[task] + 1 }))}>Choose another</button>
							</span>
						)}
					</div>
				)}
			</div>
		);
	}

	return (
		<div className="room-model-section">
			{!lookNext && <PaneHeader title="Model" line={oneModel ? ONE_MODEL_LINE : MODEL_PANE_LINE} />}
			{damaged && <p className="room-model-damaged" role="status">{damagedPaneLine(roomReadOnly, readOnly, oneModel, held)}</p>}
			<div className="settings-rows">
				{lookNext ? row("conversation", "Model", CHAT_MODEL_ANSWERS_LINE, "Conversation model") : row("conversation", "Conversation", oneModel ? CHAT_MODEL_STARTS_LINE : CONVERSATION_SUB)}
				{!oneModel && row("memory", lookNext ? "Memory model" : "Memory", MEMORY_MODEL_RUNS_LINE, "Memory model")}
			</div>
			{providersError && (
				<div className="room-model-error" role="alert">
					<span>{providersError}</span>{" "}
					<button className="rs-btn" type="button" onClick={() => setProvidersAsk((ask) => ask + 1)}>Try again</button>
				</div>
			)}
			{error && <p className="room-model-error" role="alert">{error}</p>}
		</div>
	);
}
