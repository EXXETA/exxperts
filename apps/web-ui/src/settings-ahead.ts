// What Settings and Usage show is read as their menu opens, so that a page opened from it is there whole: it would come
// first with its title, then with its rows. Each page still reads for itself as it opens.
import { apiFetch, fetchJson } from "./api";
import { keepAhead, keepNow } from "./components/kept-state";
import { fetchGlobalInstructions } from "./components/GlobalInstructionsSection";
import { knownRemoteClientContext } from "./remote-client-context";
import { fetchAiDefaults, fetchRoomModelProviders } from "./room-models-api";
import { fetchSkills } from "./skills-api";
import { fetchRemoteDevices, fetchRemoteRooms, fetchRemoteStatus } from "./remote-access-api";
import { keepRoomConnectors, readConnectorList } from "./connectors-list-kept";
import { fetchPersistentRoomMcpConnectors, fetchPersistentRoomSkillSettings } from "./persistent-room-management-api";
import { fetchRoomInstructions, roomInstructionsKey } from "./components/RoomInstructionsSection";
import { usageOf, type UsageAnswer } from "./usage-view";

/** Not again while the menu is opened and closed. */
const AGAIN_MS = 10_000;
let read = -Infinity;
/** Settings wait at most this long for what they show: past it they open and say they read. */
const WITHIN_MS = 250;
const within = (reads: Promise<unknown>[]): Promise<void> => Promise.race([Promise.allSettled(reads), new Promise((resolve) => setTimeout(resolve, WITHIN_MS))]).then(() => {});
let reading: Promise<void> = Promise.resolve();

/** Settles once Settings can open whole: at once where they were read a moment ago. */
export function readSettingsAhead(): Promise<void> {
	// Only at the computer itself: a paired device may not read all of it, and a shared server asks who may see whose usage first.
	const context = knownRemoteClientContext();
	if (!context || context.remote || context.sharedServer || performance.now() - read < AGAIN_MS) return reading;
	read = performance.now();
	const reads: Promise<unknown>[] = [];
	const ahead = <T,>(key: string, answer: Promise<T>, as: (value: T) => unknown = (value) => value) => void reads.push(answer.then((value) => keepAhead(key, as(value))));
	ahead("your-name", fetchJson<{ yourName: unknown }>("/api/your-name"), ({ yourName }) => ({ is: yourName }));
	ahead("keep-awake", fetchJson("/api/keep-awake"));
	ahead("global-instructions", fetchGlobalInstructions());
	ahead("ai-defaults", fetchAiDefaults());
	ahead("model-providers", fetchRoomModelProviders());
	ahead("login-providers", fetchJson<{ providers: unknown }>("/api/auth/providers"), ({ providers }) => providers);
	ahead("voice-settings", fetchJson("/api/voice/settings"));
	ahead("notes-by", fetchJson<{ rows: unknown[] }>("/api/notes-by"), ({ rows }) => rows);
	reads.push(readConnectorList());
	reads.push(Promise.all([fetchRemoteStatus(), fetchRemoteDevices(), fetchRemoteRooms()]).then(([status, devices, rooms]) => { keepAhead("remote-access-page.tsx:devices", devices); keepAhead("remote-access-page.tsx:rooms", rooms); keepAhead("remote-access-page.tsx:status", status); }));
	reads.push(fetchSkills().then((skills) => { keepAhead("skills", skills); keepAhead("skills-read", true); }));
	const json = async (from: string) => { const answer = await apiFetch(from); if (!answer.ok) throw new Error(from); return answer.json(); };
	ahead("usage", json("/api/usage/sums?seen=") as Promise<UsageAnswer>, usageOf);
	ahead("usage-plans", json("/api/usage/plans") as Promise<{ plans: unknown }>);
	ahead("month-limits", json("/api/usage/limit"));
	return reading = within(reads);
}

/** What a room's settings show, read as they are asked for: the window then comes up once, whole. */
export function readRoomSettingsAhead(roomId: string): Promise<void> {
	const keep = async <T,>(key: string, answer: Promise<T>) => keepNow(key, await answer);
	const reads = [
		keep("model-providers", fetchRoomModelProviders()),
		keep(roomInstructionsKey(roomId), fetchRoomInstructions(roomId)),
		keep(`room-skills-library:${roomId}`, fetchSkills()),
		keep(`room-skills-on:${roomId}`, fetchPersistentRoomSkillSettings(roomId).then(({ skills }) => skills)),
		// Both or neither: which are on, and how each one is.
		Promise.all([fetchPersistentRoomMcpConnectors(roomId), ...(knownRemoteClientContext()?.sharedServer === false ? [readConnectorList()] : [])]).then(([read]) => keepRoomConnectors(roomId, read)),
	];
	return within(reads);
}
