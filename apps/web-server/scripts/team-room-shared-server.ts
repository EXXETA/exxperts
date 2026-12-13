// Loaded before team-room-session-smoke.ts's server, to make it a shared
// server whose person is named by the smoke: the `smoke_person` cookie, or one
// made-up person when there is none. It fills only what the smoke needs: who
// a room page's person is, with the name others see (Lena and Ben for the two
// people the smoke names, none for anyone else, and the same names for who sent
// a message, of whom one person has left; a page with the
// `smoke_person_unread` cookie is one whose person can't be read); who may join a room's live
// session (a page of the person whose page opened it, and of the one person its
// `smoke_shares_with` cookie names, never anyone by default; anyone else's gets
// stand-in words); a route that ends a page's live
// connection as a sign-out does (POST /smoke/end-pages?page=<label>, every page
// of the person when no label), one that shortens a room's quiet spell
// (POST /smoke/quiet-spell?ms=<ms>), and one that removes the person from a
// room as removing a person from a team room does: their connections close,
// then the questions of an answer they asked for are declined
// (POST /smoke/remove-person?room=<id>). With TEAM_ROOM_LINE=1 the room has a
// waiting line: the two people the smoke names may use it. With
// ROOM_OPEN_HOLD_DIR, a `join-arm` file there holds the next page's join before
// it is answered: `join-held` is written, and the answer comes once `join-go`
// exists (at most 30 s).
import fs from "node:fs";
import path from "node:path";
import type { FastifyRequest } from "fastify";
import { registerServerHooks, type LiveConnection } from "../src/server-hooks.js";
import { endQuestionsOf, shortenRoomQuietSpellForSmoke } from "../src/room-live-sessions.js";

const cookieOf = (req: FastifyRequest, name: string): string | undefined => {
	const header = String(req.headers.cookie ?? "");
	for (const part of header.split(";")) {
		const [key, ...value] = part.trim().split("=");
		if (key === name) return decodeURIComponent(value.join("="));
	}
	return undefined;
};
const personOf = (req: FastifyRequest) => cookieOf(req, "smoke_person") ?? "smoke-person-a";
// The names other people in a room see, by person; a person not listed has none, and `smoke-person-left` is no longer known.
const NAMES: Readonly<Record<string, string>> = { "smoke-person-a": "Lena", "smoke-person-b": "Ben" };
const LEFT = "smoke-person-left";

const open = new Set<{ person: string; page: string | undefined; connection: LiveConnection }>();

registerServerHooks({
	connectionOpened: (req, connection) => {
		const entry = { person: personOf(req), page: cookieOf(req, "smoke_page"), connection };
		open.add(entry);
		(connection as unknown as { on(event: "close", listener: () => void): void }).on("close", () => open.delete(entry));
	},
	routes: (app) => {
		app.post("/smoke/end-pages", async (req) => {
			const page = (req.query as { page?: string }).page;
			let ended = 0;
			for (const entry of [...open]) {
				if (entry.person !== personOf(req) || (page !== undefined && entry.page !== page)) continue;
				entry.connection.close(4401, "signed_out");
				ended++;
			}
			return { ended };
		});
		app.post("/smoke/remove-person", async (req) => {
			const room = String((req.query as { room?: string }).room ?? "");
			const by = { person: personOf(req), space: "smoke-space" };
			for (const entry of [...open]) if (entry.person === by.person) entry.connection.close(4403, "removed");
			endQuestionsOf(room, by);
			return { removed: by.person };
		});
		app.post("/smoke/quiet-spell", async (req) => {
			const ms = Number((req.query as { ms?: string }).ms);
			if (!Number.isInteger(ms) || ms < 0) throw new Error("ms must be a whole number");
			shortenRoomQuietSpellForSmoke(ms);
			return { ms };
		});
	},
	roomPerson: (req) => {
		if (cookieOf(req, "smoke_person_unread") !== undefined) throw new Error("the smoke's stand-in for a person that can't be read");
		return { person: personOf(req), space: "smoke-space", name: NAMES[personOf(req)] ?? "" };
	},
	personName: (who) => (who.person === LEFT ? undefined : NAMES[who.person] ?? ""),
	liveSessionJoins: (req) => {
		const opener = personOf(req);
		const sharesWith = cookieOf(req, "smoke_shares_with");
		const answer = (joinReq: FastifyRequest) => personOf(joinReq) === opener || (sharesWith !== undefined && personOf(joinReq) === sharesWith) ? "admit" as const : { code: "smoke_not_yours", message: "The smoke's stand-in for another person's page.", close: { code: 4403, reason: "smoke_not_yours" } };
		return (joinReq) => joinHeld() ? joinLetGo().then(() => answer(joinReq)) : answer(joinReq);
	},
	...(process.env.TEAM_ROOM_LINE === "1" ? { personMayUseRoom: (_room: string, who: { readonly person: string }) => who.person in NAMES } : {}),
});

const holdDir = process.env.ROOM_OPEN_HOLD_DIR;
/** Whether this join is the one `join-arm` holds: taken once, and said in `join-held`. */
function joinHeld(): boolean {
	if (!holdDir) return false;
	try {
		fs.renameSync(path.join(holdDir, "join-arm"), path.join(holdDir, "join-held"));
		fs.writeFileSync(path.join(holdDir, "join-held"), "held\n");
		return true;
	} catch {
		return false;
	}
}
async function joinLetGo(): Promise<void> {
	for (const until = Date.now() + 30_000; holdDir && !fs.existsSync(path.join(holdDir, "join-go")) && Date.now() < until;) await new Promise((resolve) => setTimeout(resolve, 20));
}
