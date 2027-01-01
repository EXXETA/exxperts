import { fetchJson } from "./api";

/**
 * "Your name" is the same person room after room on one machine, so the last
 * one used, or chosen in Settings, is kept and not asked for again. A per-viewer convenience: no room
 * status carries it, and a browser without storage simply asks.
 */
const LAST_USER_NAME_KEY = "exxperts.lastUserName";

export function readLastUserName(): string {
	try {
		return localStorage.getItem(LAST_USER_NAME_KEY) ?? "";
	} catch {
		return "";
	}
}

/** A room made with no name given changes nothing: the person is still who they were. */
export function rememberLastUserName(name: string): void {
	if (!name.trim()) return;
	try {
		localStorage.setItem(LAST_USER_NAME_KEY, name);
	} catch {}
}

/** The name of the computer's own account. A phone and a shared server have no such answer, and it throws. */
export const accountName = async (): Promise<string | null> => (await fetchJson<{ name: string | null }>("/api/account-name")).name;

/** The name chosen in Settings, or the one the first room was told. A phone and a shared server have no such answer, and it throws. */
export const savedUserName = async (): Promise<string | null> => {
	const { yourName, inRooms } = await fetchJson<{ yourName: { name: string } | null; inRooms: string | null }>("/api/your-name");
	return yourName?.name ?? inRooms;
};

/** A name typed for the first room is the person's name in Settings too. One that couldn't be saved is still known to that room. */
export const keepTypedName = (name: string): void => void fetchJson("/api/your-name", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name }) }).catch(() => {});

/** The person's name where one is known without asking, else "". */
export const knownUserName = async (): Promise<string> => readLastUserName().trim() || (await savedUserName().catch(() => null)) || (await accountName().catch(() => null)) || "";
