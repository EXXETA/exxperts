import { useEffect, useState } from "react";
import { withoutServiceLine } from "../api";
import { credentialGoneWords, modelCredentialWords, sharedCredentialState } from "../../../web-server/src/model-not-offered";
import { rememberGone } from "../memory-surface-copy";
import { modelDisplayName, modelOnProvider } from "../model-names";
import { NEW_ADMIN_HINT, SHARED_SERVER_ADMIN_LINE, sharedServerNonAdmin, useRemoteClientContext } from "../remote-client-context";
import { fetchAiDefaults, fetchRoomModelProviders, keyRefusalMarks, putAiDefaults } from "../room-models-api";
import type { AiDefaultsView, RoomModelLock, RoomModelLockView, RoomModelProviderView, RoomModelTask } from "../types";
import { GroupHeader } from "./pane-header";
import { useSettingsLookNext } from "../settings-look";
import { RoomModelPicker, useKeyRefusals } from "./room-model-picker";

// AI setup's first group: the models a room uses until it sets its own in
// Room settings, Model. The same rows and the same picker as the pane: one row
// on the desktop, where a room has one model. A default that cannot run (its
// provider signed out, or no longer offered) says so, and the rooms on it wait:
// nothing runs in its place. A provider whose saved key was refused at the last
// call has its models muted in the pickers.

/** The line under the Memory list while a model is too small for a room on the default (draft). */
const DEFAULT_TOO_SMALL_LINE = "A Memory model must read all of a room's memory at once. To use a smaller one as the default, give that room its own Memory model, or lower its memory budget.";

function lockName(lock: RoomModelLockView): string {
	return modelDisplayName({ model: lock.model, modelLabel: lock.label, provider: lock.provider }) || lock.name;
}

/** `member`: a shared server's member, who reads the defaults but cannot change them; the admin keeps the words that say what to do here. */
export function defaultUnavailableSentence(row: AiDefaultsView[RoomModelTask], member: boolean): string | null {
	if (!row.stored || !row.reason || row.effective) return null;
	const named = modelOnProvider(lockName(row.stored), row.stored.providerLabel);
	const gone = row.keyGone ? "key-missing" : "signed-out";
	if (member) return `${named} ${row.reason === "signed-out" ? sharedCredentialState(gone) : "is no longer offered"}. Rooms on this default wait until your admin chooses another.`;
	const words = modelCredentialWords(lockName(row.stored), row.stored.providerLabel, named, gone);
	return row.reason === "signed-out"
		? `${words.subject} ${words.state}. Rooms on this default wait until you ${credentialGoneWords(gone).again.toLowerCase()} or choose another here.`
		: `${named} is no longer offered. Rooms on this default wait until you choose another here.`;
}

/** onSaved: a default was saved; Home's AI setup state follows the model status, which it changes. */
export function AiDefaultsGroup({ refreshKey, serviceBack, onSaved }: { refreshKey?: string; /** Counts the page's reconnects after an outage. */ serviceBack?: number; onSaved?: () => void }) {
	const lookNext = useSettingsLookNext();
	const remoteClient = useRemoteClientContext();
	// A read-only device sees the defaults but cannot change them; on a shared
	// server only its admin may, so for everyone else they read the same way,
	// with one line.
	const readOnly = (remoteClient.remote && remoteClient.capability !== "full") || sharedServerNonAdmin(remoteClient);
	const [defaults, setDefaults] = useState<AiDefaultsView | null>(null);
	const [providers, setProviders] = useState<RoomModelProviderView[]>([]);
	// Read again each time a picker opens: a key saved again above clears its marks.
	const { refusals, refresh: refreshRefusals } = useKeyRefusals();
	const marks = keyRefusalMarks(refusals);
	const [saving, setSaving] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [loadAttempt, setLoadAttempt] = useState(0);

	// Re-read when the provider set or a sign-in changes (the caller's key), and
	// when the service answers again after an outage.
	useEffect(() => {
		let cancelled = false;
		Promise.all([fetchAiDefaults(), fetchRoomModelProviders()]).then(([nextDefaults, nextProviders]) => {
			if (cancelled) return;
			setDefaults(nextDefaults);
			setProviders(nextProviders);
			setError(withoutServiceLine);
		}, (e) => { if (!cancelled) setError((e as Error).message); });

		return () => { cancelled = true; };
	}, [refreshKey, serviceBack, loadAttempt]);

	async function save(task: RoomModelTask, lock: RoomModelLock) {
		setSaving(true);
		setError(null);
		try {
			setDefaults(await putAiDefaults({ [task]: lock }));
			onSaved?.();
		} catch (e) {
			setError((e as Error).message);
		} finally {
			setSaving(false);
		}
	}

	function row(task: RoomModelTask, label: string, sub?: string) {
		const view = defaults?.[task];
		const unavailable = view ? defaultUnavailableSentence(view, sharedServerNonAdmin(remoteClient)) : null;
		const value = view?.stored ?? view?.effective ?? null;
		return (
			<div className="settings-row room-model-row">
				<div className="settings-row-main">
					<span className="settings-row-label">{label}</span>
					{sub && !unavailable && <span className="settings-row-sub">{sub}</span>}
					{unavailable && <span className="settings-row-sub room-model-unavailable">{unavailable}</span>}
				</div>
				<div className="settings-row-value">
					{(defaults || !lookNext) && <RoomModelPicker
						providers={providers}
						task={task}
						value={value ? { provider: value.provider, model: value.model } : null}
						disabled={readOnly || saving || !defaults}
						ariaLabel={`Default ${label.toLowerCase()} model`}
						unpickable={new Map((view?.tooSmall ?? []).map((lock) => [`${lock.provider}/${lock.model}`, `Too small for ${lock.room ?? "a room"}'s memory`]))}
						unpickableLine={DEFAULT_TOO_SMALL_LINE}
						providerMarks={marks}
						onOpen={refreshRefusals}
						onPick={(lock) => void save(task, lock)}
					/>}
				</div>
			</div>
		);
	}

	return (
		<div className="settings-group ai-defaults-group">
			<GroupHeader kicker="Default models" />
			{/* Defaults that could not be read are not "Choose a model": the line below says why. */}
			{(defaults || !error) && (
				<div className="settings-rows">
					{row("conversation", "Conversation", lookNext ? "Answers you" : undefined)}
					{!rememberGone(remoteClient) && row("memory", "Memory", lookNext ? "Keeps what your rooms should remember" : undefined)}
				</div>
			)}
			{remoteClient.sharedServer && readOnly && (
				<>
					<p className="cli-note">{SHARED_SERVER_ADMIN_LINE}</p>
					<p className="cli-note">{NEW_ADMIN_HINT}</p>
				</>
			)}
			{error && <p className="room-model-error" role="alert"><span>{error}</span>{lookNext && !defaults && <button type="button" className="rs-btn" onClick={() => { setError(null); setLoadAttempt((attempt) => attempt + 1); }}>Try again</button>}</p>}
		</div>
	);
}
