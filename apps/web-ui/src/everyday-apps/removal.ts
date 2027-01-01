import { CONNECTOR_WORDS, shownName } from "../connector-rows";
import type { McpConnectorStatus } from "../mcp-api";
import { fetchScheduledTasks } from "../persistent-room-schedules-api";
import { fetchEverydayAccounts } from "./api";
import { APPS } from "./words";

const TASKS_NAMED = 3;

/** What of a sign-in goes with the connector. */
async function signInOf(server: McpConnectorStatus): Promise<string> {
	const app = server.everyday?.app;
	if (app === "slack" || server.key !== "none") return app === "slack" ? "Its token" : "Its key";
	if (app === "google" || app === "microsoft" || app === "drive" || app === "notion" || app === "linear") return "Its sign-in";
	const account = await fetchEverydayAccounts().then(({ accounts }) => accounts.find((one) => one.name === server.name), () => undefined);
	return account?.readsOnly ? "Its private link" : "Its password";
}

/** The tasks that run in rooms which lose the app. Which of them need it, nobody can know before they run. */
async function tasksThere(server: McpConnectorStatus): Promise<string[]> {
	const rooms = new Set(server.usedIn?.map((room) => room.id));
	if (rooms.size === 0) return [];
	return fetchScheduledTasks().then((all) => all.rooms.filter(({ room }) => rooms.has(room.id)).flatMap(({ jobs }) => jobs.filter((job) => job.enabled).map((job) => job.name)), () => []);
}

/** The question before an everyday app is removed, and what the page says once it is: what of it leaves this computer, who loses it, and that it can come back. `done` is told what the key store kept (`removeMcpServer`). */
export async function everydayRemoval(server: McpConnectorStatus): Promise<{ body: string; done: (secretLeft?: string) => string }> {
	const app = server.everyday!.app;
	const [signIn, tasks] = await Promise.all([signInOf(server), tasksThere(server)]);
	const named = tasks.slice(0, TASKS_NAMED).join(", ");
	const body = [
		`${signIn} is deleted from this computer. ${APPS[app].what[0].toUpperCase()}${APPS[app].what.slice(1)} itself stays as it is.`,
		server.usedIn?.length ? CONNECTOR_WORDS.removeRooms(server.usedIn.map((room) => room.name)) : null,
		tasks.length > 0 ? `Scheduled tasks there go on without it: ${named}${tasks.length > TASKS_NAMED ? ` and ${tasks.length - TASKS_NAMED} more` : ""}.` : null,
		"To use it again, connect it again.",
	].filter((line): line is string => line !== null).join(" ");
	return {
		body,
		done: (secretLeft) => secretLeft
			? `${shownName(server)} is removed. ${signIn} may still be in this computer's key store, which may be locked. Unlock it and delete the entry “Exxperts” with ${secretLeft} there.`
			: `${shownName(server)} is removed. ${signIn} is deleted from this computer.`,
	};
}
