/**
 * The name the person chose in Settings (your-name.ts), or what they are
 * called in the rooms they made, or else the full name on the computer's
 * own account: offered as "Your name" the first time a browser makes a room,
 * so there is nothing to type. It is only ever a suggestion in a field, and an
 * account without a proper name suggests nothing.
 */
import os from "node:os";
import { listPersistentAgentIds } from "./persistent-agent-status.js";
import { accountFullName, givenNameFirst } from "./person-name.js";
import { putNotesRightEverywhere } from "./notes-put-right.js";
import { remoteDeviceOf, remoteRoomExposure } from "./request-checks.js";
import { app } from "./server-app.js";
import { isSharedServer } from "./server-hooks.js";
import { nameInRooms, readYourName, saveYourName } from "./your-name.js";

/** Account names that name a machine or a role, not a person. */
const NOT_A_PERSON = /^(root|admin|administrator|user|guest|owner|default|test|runner|ubuntu|debian|node|vagrant|docker)$/i;

/** A name fit to call someone by: a full name as it stands, a bare word with a capital, or none. */
export function personNameFrom(fullName: string, username: string): string | null {
	const full = givenNameFirst(fullName);
	if (full && full.length <= 60 && /\p{L}/u.test(full) && !NOT_A_PERSON.test(full)) return full === username ? capitalised(full) : full;
	return capitalised(username);
}

/** A username reads as a name only when it is one plain word: "maria", never "mmueller2" or "svc-build". */
function capitalised(username: string): string | null {
	const word = username.trim();
	if (!/^\p{L}{2,12}$/u.test(word) || NOT_A_PERSON.test(word)) return null;
	return word[0]!.toUpperCase() + word.slice(1);
}

// A shared server's account is the server's own, never the person's.
if (!isSharedServer()) {
	app.get("/api/account-name", async () => {
		// Someone who said their name in Settings, or for a room, is not asked again, in any browser.
		const known = readYourName() ?? nameInRooms(listPersistentAgentIds());
		if (known) return { name: known.name };
		let username = "";
		// An account the system has no entry for (some containers) has no name to give.
		try { username = os.userInfo().username; } catch {}
		return { name: username ? personNameFrom(accountFullName(), username) : null };
	});
	// `inRooms` is only for making another room; All rooms and Settings show the chosen name alone.
	app.get("/api/your-name", async (req) => ({ yourName: readYourName(), inRooms: nameInRooms(listPersistentAgentIds().filter((id) => !remoteDeviceOf(req) || !remoteRoomExposure.isHidden(id)))?.name ?? null }));
	app.put("/api/your-name", async (req, reply) => {
		try {
			const yourName = saveYourName(((req.body ?? {}) as { name?: unknown }).name);
			// The notes that call them by the name from before follow, behind this answer.
			void putNotesRightEverywhere().catch((error) => app.log.warn({ err: error }, "the notes did not take the new name"));
			return { yourName };
		} catch (error) {
			if ((error as { statusCode?: number }).statusCode === 400) return reply.code(400).send({ error: (error as Error).message });
			// The folder's own words name a path.
			app.log.error({ err: error }, "the person's name could not be saved");
			return reply.code(500).send({ error: "Your name wasn't saved. Try again." });
		}
	});
}
