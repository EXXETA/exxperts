import { useKeptState } from "./kept-state";
import { useEffect, useRef, useState } from "react";
import { withoutServiceLine } from "../api";
import { modelCredentialWords, sharedCredentialState } from "../../../web-server/src/model-not-offered";
import { rememberGone } from "../memory-surface-copy";
import { modelDisplayName, modelOnProvider } from "../model-names";
import { companyOf } from "../model-way";
import { NEW_ADMIN_HINT, SHARED_SERVER_ADMIN_LINE, sharedServerNonAdmin, useRemoteClientContext } from "../remote-client-context";
import { fetchAiDefaults, fetchRoomModelProviders, keyRefusalMarks, putAiDefaults } from "../room-models-api";
import { readAskModel } from "../ask-your-rooms-store";
import { giveRoomsAi, useRoomsAi, type RoomAnswersWith } from "../rooms-ai";
import type { AiDefaultsView, RoomModelLock, RoomModelLockView, RoomModelProviderView, RoomModelTask } from "../types";
import { GroupHeader } from "./pane-header";
import { RoomsIcon } from "./icons";
import { IconTile } from "./settings-marks";
import { lockKey, RoomModelPicker, useKeyRefusals } from "./room-model-picker";
import { listOf, plural, said, t } from "../words";

// AI models' first group: on the desktop the AI new rooms start with, one row, since
// the rooms there are have theirs, chosen in the room; on a shared server the models a
// room uses until it sets its own in Room settings, General. A default that cannot run (its
// provider signed out, or no longer offered) says so, and the rooms on it wait:
// nothing runs in its place. A provider whose saved key was refused at the last
// call has its models muted in the pickers.

/** The line under the Memory list while a model is too small for a room on the default (draft). */
const DEFAULT_TOO_SMALL_LINE = "A Memory model must read all of a room's memory at once. To use a smaller one as the default, give that room its own Memory model, or lower its memory budget.";

function lockName(lock: RoomModelLockView): string {
	return modelDisplayName({ model: lock.model, modelLabel: lock.label, provider: lock.provider }) || lock.name;
}

/** `member`: a shared server's member, who reads the defaults but cannot change them; the admin keeps the words that say what to do here. `newRooms`: only new rooms take it. */
export function defaultUnavailableSentence(row: AiDefaultsView[RoomModelTask], member: boolean, newRooms = false): string | null {
	if (!row.stored || !row.reason || row.effective) return null;
	const named = modelOnProvider(lockName(row.stored), row.stored.providerLabel);
	const gone = row.keyGone ? "key-missing" : "signed-out";
	const notOffered = `${named} is no longer offered.`;
	if (member) return `${row.reason === "signed-out" ? said(`${named} ${sharedCredentialState(gone)}.`) : notOffered} Rooms on this default wait until your admin chooses another.`;
	if (row.reason !== "signed-out") return `${notOffered} ${newRooms ? "New rooms wait until you choose another here." : "Rooms on this default wait until you choose another here."}`;
	const words = modelCredentialWords(lockName(row.stored), row.stored.providerLabel, named, gone), why = said(`${words.subject} ${words.state}.`);
	if (gone === "key-missing") return `${why} ${newRooms ? "New rooms wait until you add the key again or choose another here." : "Rooms on this default wait until you add the key again or choose another here."}`;
	return `${why} ${newRooms ? "New rooms wait until you sign in again or choose another here." : "Rooms on this default wait until you sign in again or choose another here."}`;
}

/** Up to two rooms by name, else how many. */
const roomsNamed = (rooms: readonly { name: string }[]) => (rooms.length > 2 ? plural(rooms.length, "{n} room|{n} rooms") : listOf(rooms.map(({ name }) => name)));

/**
 * After another AI was chosen for new rooms: the rooms that keep theirs can take it too, and go back. Without a change,
 * the rooms that can't answer since their AI isn't connected any more (`waiting`). With another company, the line says
 * before the press where what was said in them goes.
 */
function InAllRoomsToo({ to, provider, waiting }: { to: RoomModelLock & { name: string }; provider: { id: string; label: string }; waiting?: (model: RoomModelLock) => boolean }) {
	const { rooms, use } = useRoomsAi();
	const others = rooms.filter(({ model }) => lockKey(model) !== lockKey(to) && (!waiting || waiting(model)));
	const [state, setState] = useState<{ is: "offered" | "moving" | "back" | "returned" } | { is: "moved"; before: RoomAnswersWith[]; stay: Array<{ room: RoomAnswersWith; why: string }> }>({ is: "offered" });
	const pressed = useRef<HTMLButtonElement>(null);
	// The button pressed gives way to the next one, which takes the keys.
	useEffect(() => { if (state.is === "moved" && (!document.activeElement || document.activeElement === document.body)) pressed.current?.focus(); }, [state.is]);
	// It stands where Undo stood, so the second click of a double click must not press it.
	const move = async () => {
		setState({ is: "moving" });
		const { moved, stay } = await giveRoomsAi(others.map((room) => ({ room, to })), use);
		setState({ is: "moved", before: moved, stay });
		void readAskModel();
	};
	const undo = async (before: RoomAnswersWith[]) => {
		setState({ is: "back" });
		const { stay } = await giveRoomsAi(before.map((room) => ({ room, to: room.model })), use);
		void readAskModel();
		setState(stay.length > 0 ? { is: "moved", before: [], stay } : { is: "returned" });
	};
	if (state.is === "moved") {
		const { before, stay } = state;
		return (
			<div className="ai-in-all-rooms" role="status">
				<p>
					{before.length > 0 && <span>{stay.length > 0 || waiting ? (waiting ? plural(before.length, "{rooms} now uses {ai}.|{rooms} now use {ai}.", { rooms: roomsNamed(before), ai: to.name }) : plural(before.length, "{rooms} now uses {ai} too.|{rooms} now use {ai} too.", { rooms: roomsNamed(before), ai: to.name })) : `All your rooms now use ${to.name}.`}</span>}
					{/* Their AI isn't connected, so no room can be put back on it: no Undo that would only fail. */}
					{before.length > 0 && !waiting && <button ref={pressed} type="button" className="rs-text-btn" onClick={() => void undo(before)}>Undo</button>}
				</p>
				{stay.map(({ room, why }) => <p key={room.id}>{`${room.name}: ${why}`}</p>)}
			</div>
		);
	}
	if (others.length === 0) return null;
	const elsewhere = others.some(({ model }) => companyOf({ id: model.provider, label: model.providerLabel }) !== companyOf(provider));
	const one = others.length === 1;
	return (
		<div className="ai-in-all-rooms" role="status">
			<p>
				<span>{state.is === "returned" ? `Your rooms have their AI back. New rooms start with ${to.name}.` : waiting ? `${roomsNamed(others)} can't answer: ${one ? "its" : "their"} AI isn't connected.` : others.length === rooms.length ? "The rooms you have keep their AI." : one ? `${roomsNamed(others)} keeps its AI.` : `${roomsNamed(others)} keep their AI.`}</span>
				<button type="button" className="rs-text-btn" disabled={state.is === "moving" || state.is === "back"} onClick={(e) => { if (e.detail <= 1) void move(); }}>{state.is === "moving" ? "Changing…" : state.is === "back" ? "Undoing…" : waiting ? `Use ${to.name} there` : "Use it in all rooms too"}</button>
			</p>
			{elsewhere && <p>{`If you do, what was said ${waiting && one ? "there" : "in them"} goes to ${companyOf(provider)}.`}</p>}
		</div>
	);
}

/** onSaved: a default was saved; All rooms' AI setup state follows the model status, which it changes. */
export function AiDefaultsGroup({ refreshKey, serviceBack, onSaved }: { refreshKey?: string; /** Counts the page's reconnects after an outage. */ serviceBack?: number; onSaved?: () => void }) {
	const remoteClient = useRemoteClientContext();
	// A read-only device sees the defaults but cannot change them; on a shared
	// server only its admin may, so for everyone else they read the same way,
	// with one line.
	const readOnly = (remoteClient.remote && remoteClient.capability !== "full") || sharedServerNonAdmin(remoteClient);
	// On a shared server the rooms without an AI of their own follow this one.
	const forNewRooms = !remoteClient.sharedServer;
	const [defaults, setDefaults] = useKeptState<AiDefaultsView | null>("ai-defaults", null);
	const [providers, setProviders] = useKeptState<RoomModelProviderView[]>("model-providers", []);
	// Read again each time a picker opens: a key saved again above clears its marks.
	const { refusals, refresh: refreshRefusals } = useKeyRefusals();
	const marks = keyRefusalMarks(refusals);
	const [saving, setSaving] = useState(false);
	/** What was just chosen for new rooms, while this page stays open. */
	const [chosen, setChosen] = useState<RoomModelLock | null>(null);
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
			if (task === "conversation" && forNewRooms) setChosen(lock);
			// The window that asks all rooms may stand open behind this page, and its box names the AI that answers there.
			if (forNewRooms) void readAskModel();
			onSaved?.();
		} catch (e) {
			setError((e as Error).message);
		} finally {
			setSaving(false);
		}
	}

	function row(task: RoomModelTask, label: string, sub?: string) {
		const view = defaults?.[task];
		const unavailable = view ? defaultUnavailableSentence(view, sharedServerNonAdmin(remoteClient), forNewRooms) : null;
		const value = view?.stored ?? view?.effective ?? null;
		return (
			<div className="settings-row room-model-row">
				{task === "conversation" && <IconTile><RoomsIcon size={16} /></IconTile>}
				<div className="settings-row-main">
					<span className="settings-row-label">{label}</span>
					{sub && !unavailable && <span className="settings-row-sub">{sub}</span>}
					{unavailable && <span className="settings-row-sub room-model-unavailable">{unavailable}</span>}
				</div>
				<div className="settings-row-value">
					{defaults && <RoomModelPicker
						providers={providers}
						task={task}
						value={value ? { provider: value.provider, model: value.model } : null}
						disabled={readOnly || saving || !defaults}
						ariaLabel={task === "memory" ? t("Default memory model") : t("Default conversation model")}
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

	const now = defaults?.conversation?.effective;
	const chosenHere = chosen && now && lockKey(chosen) === lockKey(now) ? now : null;
	const answers = (lock: RoomModelLock) => providers.some(({ id, ready, conversation }) => id === lock.provider && ready && conversation.some(({ model }) => model === lock.model));

	// Before any AI is connected there is nothing to choose: the ways to connect one, below, come first.
	if (!remoteClient.sharedServer && defaults && !defaults.conversation?.stored && !providers.some((provider) => provider.ready)) return null;

	return (
		<div className="settings-group ai-defaults-group is-first">
			{!forNewRooms && <GroupHeader kicker="Rooms answer with" />}
			{/* Defaults that could not be read are not "Choose a model": the line below says why. */}
			{(defaults || !error) && (
				<div className="settings-rows">
					{row("conversation", forNewRooms ? "New rooms start with" : "All rooms", forNewRooms ? "For one room, press the AI's name under its message box" : "Unless a room has its own")}
					{!rememberGone(remoteClient) && row("memory", "Rooms remember with")}
				</div>
			)}
			{chosenHere && <InAllRoomsToo key={lockKey(chosenHere)} to={{ ...chosenHere, name: lockName(chosenHere) }} provider={{ id: chosenHere.provider, label: chosenHere.providerLabel }} />}
			{forNewRooms && now && !chosenHere && answers(now) && !readOnly && <InAllRoomsToo to={{ ...now, name: lockName(now) }} provider={{ id: now.provider, label: now.providerLabel }} waiting={(lock) => !answers(lock)} />}
			{remoteClient.sharedServer && readOnly && (
				<>
					<p className="cli-note">{SHARED_SERVER_ADMIN_LINE}</p>
					<p className="cli-note">{NEW_ADMIN_HINT}</p>
				</>
			)}
			{error && <p className="room-model-error" role="alert"><span>{error}</span>{!defaults && <button type="button" className="rs-btn" onClick={() => { setError(null); setLoadAttempt((attempt) => attempt + 1); }}>Try again</button>}</p>}
		</div>
	);
}
