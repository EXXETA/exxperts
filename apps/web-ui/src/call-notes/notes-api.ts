import type { NotesDraft, NotesMark, SaidLine, WaitingNotes } from "../../../web-server/src/call-notes/shapes";
import { fetchJson } from "../api";

const at = (roomId: string, more = "") => `/api/persistent-agents/${encodeURIComponent(roomId)}/call-notes${more}`;
const body = (what: unknown, method = "POST"): RequestInit => ({ method, headers: { "content-type": "application/json" }, body: JSON.stringify(what) });

export const readNotes = (roomId: string) => fetchJson<{ notes: WaitingNotes[] }>(at(roomId)).then(({ notes }) => notes);
export const writeNotes = (roomId: string, id: string) => fetchJson<unknown>(at(roomId, `/${id}/write`), { method: "POST" });
export const countPeople = (roomId: string, id: string, count: number) => fetchJson<{ said: SaidLine[] }>(at(roomId, `/${id}/people`), body({ count })).then(({ said }) => said);
/** `was`: the notes before the person's changes, so that nothing another window changed is taken back. Its changes come as `draft`. */
export const keepDraft = (roomId: string, id: string, draft: NotesDraft, was: NotesDraft) => fetchJson<{ draft?: NotesDraft }>(at(roomId, `/${id}`), body({ draft, was }, "PUT"));
export const saveNotes = (roomId: string, id: string, draft: NotesDraft, was: NotesDraft, how: { remember: boolean; words: boolean }) => fetchJson<{ mark: NotesMark; inChat: boolean }>(at(roomId, `/${id}/save`), body({ draft, was, ...how }));
export const dropNotes = (roomId: string, id: string) => fetchJson<unknown>(at(roomId, `/${id}`), { method: "DELETE" });
