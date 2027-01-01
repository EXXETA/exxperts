// Which AI takes the notes, for all rooms (Settings, AI models, Taking notes) and for one room (Room settings, Memory). For
// all rooms it stands on a page of its own, since it works without a choice, a row for each connected account. A small model found by its name is only suggested, at the top of
// the list, and one of another AI than the chat's is taken only after the person read that the chat then goes there too;
// the row keeps saying so.

import { BrainIcon } from "./icons";
import { IconTile } from "./settings-marks";
import { useEffect, useState } from "react";
import type { NotesByView, NotesModel } from "../../../web-server/src/memory-learn-status-answer";
import { fetchJson } from "../api";
import { modelDisplayName, modelOnProvider } from "../model-names";
import { wayOf } from "../model-way";
import { fetchRoomModelProviders, keyRefusalMarks } from "../room-models-api";
import { useKeptState } from "./kept-state";
import type { RoomModelLock, RoomModelProviderView } from "../types";
import { useRemoteClientContext } from "../remote-client-context";
import { PageRow, PaneFoot, PaneHeader } from "./pane-header";
import { lockKey, RoomModelPicker, useKeyRefusals } from "./room-model-picker";
import { listOf, t } from "../words";

/** As the server refuses it (memory-learn-small-model.ts, LEARN_MIN_WINDOW). */
const LEAST_WINDOW = 16_000;
type Pick = RoomModelLock | "chat" | null;

/** Where words go, by the company's name: "Claude", not "Claude API key", unless the chat is on Claude as well. */
function goesTo(on: string, chatOn: string): string {
	const company = (name: string) => name.replace(/ API key$/, "");
	return company(on) === company(chatOn) ? on : company(on);
}

const TOO_WEAK = "It is very small: one of its size wrote down things nobody had said in our tests. Choose a larger one for the notes.";

/** Who takes the notes now, in words. */
export function notesByWords(view: NotesByView, these = "these rooms"): string {
	const own = view.room ? `${view.room.chat}, this room's own AI,` : "Each room's own AI";
	const { now, gone } = view;
	const who = !now ? own : now.provider === view.beside ? now.name : modelOnProvider(now.name, goesTo(now.on, view.on));
	const said = gone ? `${gone.name} can't take notes right now. Until it can, ${view.room || now ? who : "each room's own AI"} does.` : `${who} takes the notes.`;
	if (!now) return view.room?.weak ? `${said} ${TOO_WEAK}` : said;
	if (now.provider !== view.beside) return `${said} What is said in ${view.room ? "this room" : these} goes to ${goesTo(now.on, view.on)} too.${now.weak ? ` ${TOO_WEAK}` : ""}`;
	if (now.weak) return `${said} ${TOO_WEAK}`;
	return `${said} ${!now.tested ? "We haven't tested it for this, so it may miss or misread more." : view.byDefault && lockKey(view.byDefault) === lockKey(now) ? "It costs much less, and took notes as well in our tests." : "It took notes well in our tests."}`;
}

/** Something about who takes the notes that the person should read without asking for it. */
const needsReading = ({ gone, now, beside }: NotesByView): boolean => !!gone || (!!now && (now.provider !== beside || !!now.weak));

const nameOfRow = (view: NotesByView): string => wayOf({ id: view.beside, label: view.on });

/** The small AI of an account: the one the app takes there by itself, or the one it suggests. */
const smallOf = (view: NotesByView): NotesModel | undefined => view.byDefault ?? view.suggested;

export function NotesByRow({ view, label, providers, marks, readOnly, onOpen, save }: {
	view: NotesByView;
	label: string;
	providers: RoomModelProviderView[];
	marks: Map<string, string>;
	readOnly: boolean;
	onOpen: () => void;
	/** `alsoTo`: the other AI the chat then goes to, once the person read so. */
	save: (pick: Pick, alsoTo?: string) => Promise<void>;
}) {
	const [saving, setSaving] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [asked, setAsked] = useState<NotesModel | null>(null);
	const { room, pick, byDefault } = view;
	const choose = async (next: Pick, alsoTo?: string) => {
		setAsked(null);
		setError(null);
		setSaving(true);
		try {
			await save(next, alsoTo);
		} catch (e) {
			setError((e as Error).message);
		} finally {
			setSaving(false);
		}
	};
	const take = (lock: RoomModelLock) => {
		if (lock.provider === view.beside) return void choose(lock);
		const provider = providers.find((candidate) => candidate.id === lock.provider);
		const modelLabel = provider?.conversation.find((option) => option.model === lock.model)?.label;
		setError(null);
		setAsked({ ...lock, name: modelDisplayName({ ...lock, modelLabel }), on: provider?.label ?? lock.provider });
	};
	const picked = pick === "chat" ? null : pick ?? (room ? null : byDefault ?? null);
	// The small one of the same account, a press away: the list under it is long.
	const small = room ? undefined : smallOf(view);
	const own = pick === "chat" || (!room && !picked);
	const tooSmall = new Map(providers.flatMap((provider) => provider.conversation.filter((option) => option.contextWindow !== undefined && option.contextWindow < LEAST_WINDOW).map((option) => [lockKey(option), t("Can't read enough at once to take notes")] as const)));
	return (
		<div className="settings-row room-model-row notes-by-row">
			<div className="settings-row-main">
				<span className="settings-row-label">{label}</span>
				{/* In Settings the choice at the row's end already says so when nothing is set. */}
				{(room || view.now || view.gone) && <span className="settings-row-sub">{notesByWords(view)}</span>}
				{error && <span className="settings-row-sub memory-budget-over" role="alert">{error}</span>}
			</div>
			<div className="settings-row-value">
				<RoomModelPicker
					providers={providers}
					task="conversation"
					value={picked}
					shown={picked?.name ?? (own ? (room ? "This room's own AI" : "Each room's own AI") : "Same as all rooms")}
					leading={[
						...(room ? [{ name: t("Same as all rooms"), sub: room.follows?.name ?? "Each room's own AI", selected: pick === null, onPick: () => void choose(null) }] : []),
						{ name: room ? t("This room's own AI") : t("Each room's own AI"), sub: room?.chat, selected: own, onPick: () => void choose("chat") },
						...(small ? [{ name: small.name, sub: small.tested ? "Costs less, and took notes as well in our tests" : "Most likely costs less, but may miss or misread more", selected: !!picked && lockKey(picked) === lockKey(small), onPick: () => void choose({ provider: small.provider, model: small.model }) }] : []),
					]}
					disabled={readOnly || saving}
					ariaLabel={room ? "Notes by" : label}
					unpickable={tooSmall}
					providerMarks={marks}
					onOpen={onOpen}
					onPick={take}
				/>
			</div>
			{asked && (
				<div className="room-model-refused" role="status">
					<span>{`With ${asked.name}, what is said in ${room ? "this room" : `rooms on ${nameOfRow(view)}`} then goes to ${goesTo(asked.on, view.on)} too.`}</span>
					<span className="room-model-refused-actions">
						<button type="button" className="rs-btn" onClick={() => void choose({ provider: asked.provider, model: asked.model }, asked.provider)}>Use it</button>
						<button type="button" className="rs-btn" onClick={() => setAsked(null)}>Not now</button>
					</span>
				</div>
			)}
		</div>
	);
}

const put = <T,>(url: string, body: object) => fetchJson<T>(url, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

/** The connected AIs for the picker, and the marks of those whose key was refused. */
function useOffered(refreshKey?: string) {
	const [providers, setProviders] = useKeptState<RoomModelProviderView[] | null>("model-providers", null);
	const { refusals, refresh } = useKeyRefusals();
	useEffect(() => {
		let live = true;
		void fetchRoomModelProviders().then((found) => { if (live) setProviders(found); }).catch(() => {});
		return () => { live = false; };
	}, [refreshKey]);
	return { providers, marks: keyRefusalMarks(refusals), refresh };
}

/** Who takes the notes, one row for each connected account. */
function useNotesBy(refreshKey?: string) {
	const [rows, setRows] = useKeptState<NotesByView[]>("notes-by", []);
	useEffect(() => {
		let live = true;
		void fetchJson<{ rows: NotesByView[] }>("/api/notes-by").then((found) => { if (live) setRows(found.rows); }).catch(() => {});
		return () => { live = false; };
	}, [refreshKey]);
	return [rows, setRows] as const;
}

const useNotesReadOnly = () => { const client = useRemoteClientContext(); return client.remote && client.capability !== "full"; };

/** The rows themselves; `refreshKey` changes with what is connected. */
function NotesByRows({ refreshKey }: { refreshKey?: string }) {
	const [rows, setRows] = useNotesBy(refreshKey);
	const { providers, marks, refresh } = useOffered(refreshKey);
	const readOnly = useNotesReadOnly();
	if (!providers || rows.length === 0) return null;
	return (
		<div className="settings-rows">{rows.map((view) => (
			<NotesByRow key={view.beside} view={view} label={`Rooms on ${nameOfRow(view)}`} providers={providers} marks={marks} readOnly={readOnly} onOpen={refresh} save={async (pick, alsoTo) => setRows((await put<{ rows: NotesByView[] }>("/api/notes-by", { beside: view.beside, pick, alsoTo })).rows)} />
		))}</div>
	);
}

const NOTES_LINE = "After a chat, an AI writes down what the room should remember. It works by itself.";

/** The page about notes, which stands under AI models: nothing on it has to be chosen. */
export function NotesByPage() {
	return (
		<div className="landing ai-setup-page settings-notes-by">
			<PaneHeader title="Taking notes" />
			<NotesByRows />
			<PaneFoot>{NOTES_LINE}</PaneFoot>
		</div>
	);
}

/** Who takes the notes in one line, for a person who only wants to know; nothing where it takes more than that. */
function notesInShort(rows: readonly NotesByView[]): string | undefined {
	const company = (view: NotesByView) => nameOfRow(view).replace(/ (?:API key|plan)$/, "");
	const given = rows.filter((view) => view.now), others = rows.filter((view) => !view.now);
	if (given.length === 0) return "By each room's own AI";
	const names = new Set(given.map((view) => view.now!.name));
	if (names.size > 1) return undefined;
	const on = new Set(given.map((view) => (others.some((other) => company(other) === company(view)) ? nameOfRow(view) : company(view))));
	return others.length === 0 ? `By ${[...names][0]}` : t("By {name} in rooms on {ais}, by each room's own AI in the others", { name: [...names][0]!, ais: listOf([...on]) });
}

/** The way to that page from AI models: who takes the notes, or what about it needs the person's eye. */
export function NotesByPageRow({ onOpen, refreshKey }: { onOpen: () => void; refreshKey?: string }) {
	const [rows] = useNotesBy(refreshKey);
	if (rows.length === 0) return null;
	const wrong = rows.find(needsReading);
	return <div className="settings-rows"><PageRow tile={<IconTile><BrainIcon size={16} /></IconTile>} opens="notes-by" label="Taking notes" sub={wrong ? notesByWords(wrong, `rooms on ${nameOfRow(wrong)}`) : notesInShort(rows)} value={rows.some((view) => view.pick !== null) ? "Your choice" : "Automatic"} onOpen={onOpen} /></div>;
}

/** The room's own row, in Room settings, Memory: only where the room was given its own, or its own AI is too weak for notes. Who takes them is one choice for all rooms. */
export function RoomNotesByRow({ roomId, readOnly }: { roomId: string; readOnly: boolean }) {
	const [view, setView] = useKeptState<NotesByView | null>(`notes-by:${roomId}`, null);
	const { providers, marks, refresh } = useOffered();
	const url = `/api/persistent-agents/${encodeURIComponent(roomId)}/memory/learn-model`;
	useEffect(() => {
		let live = true;
		void fetchJson<{ notesBy: NotesByView | null }>(url).then((found) => { if (live) setView(found.notesBy); }).catch(() => {});
		return () => { live = false; };
	}, [url]);
	const own = !!view && (view.pick !== null || (!!view.room?.weak && !view.now));
	const [stands, setStands] = useState(false);
	useEffect(() => { if (own) setStands(true); }, [own]);
	if (!view || !providers || (!own && !stands)) return null;
	return <NotesByRow view={view} label="Notes by" providers={providers} marks={marks} readOnly={readOnly} onOpen={refresh} save={async (pick, alsoTo) => setView((await put<{ notesBy: NotesByView | null }>(url, { beside: view.beside, pick, alsoTo })).notesBy)} />;
}
