// What the question before an AI is removed asks while rooms are on it, or new ones start with it: which AI they use from
// then on. What is said in a room goes to that company, so it is named and chosen here, and "None for now" leaves them waiting.

import { type KeyboardEvent, useEffect, useState } from "react";
import { fetchJson } from "../api";
import { modelDisplayName } from "../model-names";
import { runsOnPlan, wayOf } from "../model-way";
import { fetchAiDefaults, fetchRoomModelProviders, putAiDefaults } from "../room-models-api";
import type { NotesByView } from "../../../web-server/src/memory-learn-status-answer";
import type { AuthStatusResponse, PersistentAgentAiProfileSelectionStatus, RoomModelLock } from "../types";
import { giveRoomsAi, useRoomsAi, type RoomAnswersWith } from "../rooms-ai";
import { ModelCheckIcon } from "./room-model-picker";
import { listOf, plural, t } from "../words";

interface NextAi { readonly lock: RoomModelLock; readonly name: string; readonly way: string }

export interface RoomsNext {
	/** Which rooms are on this AI, as the question says it. */
	readonly uses: { readonly line: string; readonly them: "it" | "they" };
	/** It takes notes for rooms on other AIs too. */
	readonly notes: boolean;
	/** What they can use instead, one for each other AI that is connected. */
	readonly choices: readonly NextAi[];
	/** What is picked; null leaves the rooms waiting. */
	readonly picked: RoomModelLock | null;
	readonly pick: (lock: RoomModelLock | null) => void;
}

interface OnIt { readonly newRooms: RoomModelLock | null; readonly rooms: readonly RoomAnswersWith[]; readonly all: boolean }

/** Nobody on it: no question. */
function usesWords({ newRooms, rooms, all }: OnIt): RoomsNext["uses"] | null {
	if (rooms.length === 0) return newRooms ? { line: "New rooms start with it.", them: "they" } : null;
	if (all) return { line: "Your rooms use it.", them: "they" };
	const who = [...(rooms.length > 3 ? [plural(rooms.length, "{n} room|{n} rooms")] : rooms.map(({ name }) => name)), ...(newRooms ? [t("new rooms")] : [])];
	return who.length === 1 && rooms.length === 1 ? { line: t("{who} uses it.", { who: who[0] }), them: "it" } : { line: t("{who} use it.", { who: listOf(who) }), them: "they" };
}

const sameLock = (a: RoomModelLock | null, b: RoomModelLock | null) => a?.provider === b?.provider && a?.model === b?.model;

/** Read when the question opens. `known` is false until it is known whether the rooms are on it. */
export function useRoomsNext(providerId: string | null): { known: boolean; next: RoomsNext | null; remove: (send: () => Promise<unknown>) => Promise<void> } {
	const { rooms, use } = useRoomsAi();
	const [state, setState] = useState<{ of: string; on: OnIt; notes: boolean; choices: NextAi[]; picked: RoomModelLock | null } | null>(null);
	useEffect(() => {
		setState(null);
		if (!providerId) return;
		let left = false;
		const read = async () => {
			const defaults = await fetchAiDefaults();
			const now = defaults.conversation.stored ?? defaults.conversation.effective;
			const onIt = rooms.filter(({ model }) => model.provider === providerId);
			const on: OnIt = { newRooms: now?.provider === providerId ? { provider: now.provider, model: now.model } : null, rooms: onIt, all: onIt.length === rooms.length };
			if (!usesWords(on)) return { of: providerId, on, notes: false, choices: [], picked: null };
			const [providers, profiles, auth, notesBy] = await Promise.all([fetchRoomModelProviders(), fetchJson<PersistentAgentAiProfileSelectionStatus>("/api/persistent-agent-ai-profile"), fetchJson<AuthStatusResponse>("/api/auth/status"), fetchJson<{ rows: NotesByView[] }>("/api/notes-by")]);
			const profileOf = (id: string) => profiles.profiles.find((profile) => profile.provider.id === id);
			const onPlan = (id: string) => runsOnPlan(auth.providers.find((provider) => provider.id === id));
			// First what is paid for anyway, then a gateway, then a key that is billed by use.
			const costs = (id: string) => (onPlan(id) ? 0 : profileOf(id)?.kind === "gateway" ? 1 : 2);
			const choices = providers
				.filter((provider) => provider.id !== providerId && provider.ready && !profileOf(provider.id)?.provider.keyRefused && !profileOf(provider.id)?.provider.closed)
				.flatMap((provider) => {
					const model = provider.conversation.find((option) => option.recommended) ?? provider.conversation.find((option) => option.model === provider.suggested) ?? provider.conversation[0];
					return model ? [{ lock: { provider: provider.id, model: model.model }, name: modelDisplayName({ provider: provider.id, model: model.model, modelLabel: model.label }) || model.model, way: costs(provider.id) === 2 ? `${wayOf(provider)}, can cost money` : wayOf(provider), costs: costs(provider.id) }] : [];
				})
				.sort((a, b) => a.costs - b.costs);
			return { of: providerId, on, notes: notesBy.rows.some((row) => row.beside !== providerId && row.now?.provider === providerId), choices, picked: choices[0]?.lock ?? null };
		};
		// Unread, the question stays as it is: the server moves no room to another AI by itself.
		void read().catch(() => ({ of: providerId, on: { newRooms: null, rooms: [], all: false }, notes: false, choices: [], picked: null })).then((read) => { if (!left) setState(read); });
		return () => { left = true; };
	}, [providerId]);
	const here = state?.of === providerId ? state : null;
	const uses = here && usesWords(here.on);
	return {
		known: here !== null,
		next: here && uses ? { uses, notes: here.notes, choices: here.choices, picked: here.picked, pick: (picked) => setState({ ...here, picked }) } : null,
		remove: async (send) => {
			const { on, picked } = here ?? { on: null, picked: null };
			if (!on || !picked) return void await send();
			// First, so that no room is without its answer in between; put back where the AI then stays. A room that can't
			// take the other one, its chat too long for it, waits as with "None for now", and says so itself.
			if (on.newRooms) await putAiDefaults({ conversation: picked });
			const { moved } = await giveRoomsAi(on.rooms.map((room) => ({ room, to: picked })), use);
			try {
				await send();
			} catch (e) {
				if (on.newRooms) await putAiDefaults({ conversation: on.newRooms }).catch(() => {});
				await giveRoomsAi(moved.map((room) => ({ room, to: room.model })), use);
				throw e;
			}
		},
	};
}

/** `inMenu`: inside a row's menu, which has the arrow keys itself. */
export function RoomsNextChoice({ next, inMenu, disabled }: { next: RoomsNext; inMenu?: true; disabled: boolean }) {
	if (next.choices.length === 0) return <p className="rooms-next-line">{`${next.uses.line} ${next.uses.them === "it" ? "It waits" : "They wait"} until you connect another.`}</p>;
	const rows: Array<{ lock: RoomModelLock | null; name: string; sub: string }> = [...next.choices.map(({ lock, name, way }) => ({ lock, name, sub: way })), { lock: null, name: t("None for now"), sub: next.uses.them === "it" ? "It waits until you choose" : "They wait until you choose" }];
	const arrows = (event: KeyboardEvent<HTMLElement>) => {
		if (inMenu || (event.key !== "ArrowDown" && event.key !== "ArrowUp")) return;
		event.preventDefault();
		const at = rows.findIndex(({ lock }) => sameLock(lock, next.picked)), to = (at + (event.key === "ArrowDown" ? 1 : rows.length - 1)) % rows.length;
		next.pick(rows[to].lock);
		event.currentTarget.querySelectorAll<HTMLElement>("[role=radio]")[to]?.focus();
	};
	return (
		<>
			<p className="rooms-next-line" id="rooms-next-line">{next.uses.them === "it" ? t("{line} What should it use instead?", { line: next.uses.line }) : t("{line} What should they use instead?", { line: next.uses.line })}</p>
			<span className="rooms-next" role={inMenu ? "group" : "radiogroup"} aria-labelledby="rooms-next-line" onKeyDown={arrows}>
				{rows.map(({ lock, name, sub }) => {
					const picked = sameLock(lock, next.picked);
					return (
						<button key={lock ? `${lock.provider}/${lock.model}` : "none"} type="button" className="rooms-next-row" role={inMenu ? "menuitemradio" : "radio"} aria-checked={picked} tabIndex={inMenu || picked ? undefined : -1} disabled={disabled} onClick={() => next.pick(lock)}>
							<span className="rooms-next-check">{picked && <ModelCheckIcon />}</span>
							<span className="rooms-next-words"><b>{name}</b><small>{sub}</small></span>
						</button>
					);
				})}
			</span>
			{next.notes && <p className="rooms-next-line">It takes the notes in other rooms too. That goes back to automatic.</p>}
		</>
	);
}
