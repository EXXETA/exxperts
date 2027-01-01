import { useEffect, useState } from "react";
import { readConnectorList } from "../connectors-list-kept";
import { shownName } from "../connector-rows";
import { whenForgotten } from "../components/kept-state";
import type { McpConnectorStatus } from "../mcp-api";
import { fetchPersistentRoomMcpConnectors, updatePersistentRoomMcpConnector } from "../persistent-room-management-api";
import { type EverydayApp, everydayAppOf, everydayAppsChanged, onEverydayAppsChanged, waitsForSignIn } from "./connect-store";
import { canBeConnected } from "./microsoft-offered";
import { language, listOf, t } from "../words";

/** The words that show a task wants an app, and the names of other connectors that may give it: with one of those on, nothing is said. */
const WANTS: ReadonlyArray<{ app: EverydayApp; name: string; words: RegExp; others: RegExp }> = [
	{ app: "mail", name: t("mail"), words: /\b(?:e-?mails?|mails?|inbox|posteingang)\b/i, others: /mail|outlook/i },
	{ app: "calendar", name: t("calendar"), words: /\b(?:calendar|kalender|appointments?|termine?)\b/i, others: /calendar|kalender|outlook/i },
	{ app: "slack", name: "Slack", words: /\bslack\b/i, others: /slack/i },
	{ app: "google", name: "Google Drive", words: /\bgoogle (?:drive|docs?|sheets?)\b/i, others: /drive/i },
	{ app: "microsoft", name: "Microsoft", words: /\b(?:one ?drive|share ?point|microsoft teams|teams (?:chats?|channels?|messages?))\b/i, others: /microsoft|onedrive|sharepoint|teams/i },
	{ app: "notion", name: "Notion", words: /(?=Notion)(?<=\S\s+)Notion\b/, others: /notion/i },
	{ app: "linear", name: "Linear", words: /(?=Linear)(?<=\S\s+)Linear\b/, others: /linear/i },
];

const REMINDS = /^\s*(?:remind \S+ (?:to|that)|erinnere \S+ (?:daran|an))\b/i;

const appsOf = (server: McpConnectorStatus): EverydayApp[] => [everydayAppOf(server) ?? [], server.everyday?.also ?? []].flat();

type Reach = { roomId: string; apps: ReadonlySet<EverydayApp>; mailAccount: boolean; names: string; /** Connected, but off in this room. */ off: ReadonlyArray<{ app: EverydayApp; name: string; shown: string }> };
/** What each room could reach as last read: a card drawn again says it at once. */
const lastReach = new Map<string, Reach>();
whenForgotten(() => lastReach.clear());

/** Under a task's instructions: what they ask for and the room can't reach. A task runs with nobody there to connect it, so it is said before it is saved. */
export function TaskNeeds({ prompt, mailComes = false, roomId, roomName }: { prompt: string; /** The task starts when a mail comes, and only a mail account of its own is looked at for that (mail-waits.ts). */ mailComes?: boolean; roomId: string; roomName: string }) {
	const [has, setHas] = useState<Reach | null>(() => lastReach.get(roomId) ?? null);
	const [busy, setBusy] = useState(false);
	const [failed, setFailed] = useState(false);
	// A reminder says something to the person and opens nothing: "Say that the appointment moved" needs no calendar.
	const wanted = REMINDS.test(prompt) ? [] : WANTS.filter(({ app, words }) => canBeConnected(app) && words.test(prompt));
	const ask = roomId !== "" && wanted.length > 0;
	useEffect(() => {
		if (!ask) return;
		let gone = false;
		const read = () => void Promise.all([readConnectorList(), fetchPersistentRoomMcpConnectors(roomId)]).then(([list, own]) => {
			const on = new Set(own.granted.map((one) => one.name));
			const mine = list.servers.filter((server) => on.has(server.name));
			const now: Reach = { roomId, apps: new Set(mine.flatMap((server) => appsOf(server))), mailAccount: mine.some((server) => everydayAppOf(server) === "mail"), names: [...on].join(" "), off: list.servers.flatMap((server) => (on.has(server.name) || waitsForSignIn(server) ? [] : appsOf(server).map((app) => ({ app, name: server.name, shown: shownName(server) })))) };
			lastReach.set(roomId, now);
			if (!gone) setHas(now);
		}, () => undefined);
		read();
		const stop = onEverydayAppsChanged(read);
		return () => { gone = true; stop(); };
	}, [ask, roomId]);
	if (!ask || has?.roomId !== roomId) return null;
	const missing = wanted.filter(({ app, others }) => !has.apps.has(app) && !others.test(has.names)).map(({ app, name }) => ({ app, name }));
	if (mailComes && has.apps.has("mail") && !has.mailAccount) return <span className="sched-line task-needs" role="status">This can't start yet: new mail isn't looked for in an account from Google. It takes one connected under Mail, in Settings, under Connectors.</span>;
	if (missing.length === 0) return null;
	const ready = has.off.filter((one) => missing.some(({ app }) => app === one.app));
	const letIn = async (name: string) => {
		setBusy(true);
		setFailed(await updatePersistentRoomMcpConnector(roomId, "grant", name).then(() => false, () => true));
		setBusy(false);
		everydayAppsChanged();
	};
	const nameOf = ({ app, shown }: (typeof ready)[number]) => (ready.filter((one) => one.app === app).length > 1 ? shown : missing.find((one) => one.app === app)!.name);
	const lacking = missing.map(({ name }) => name);
	const names = language() === "en" ? lacking.join(" or ") : listOf(lacking, "or");
	// One press where the account is connected already. A room a phone only looks at refuses the change, and the way there is said instead.
	return (
		<span className="sched-line task-needs" role="status">
			{ready.length === 0 || failed
				? `${roomName} has no ${names} yet, so this task can't use it. Connect it in the room's settings, under Connectors.`
				: <>{`${roomName} can't use your ${names} yet.`} {ready.map((one) => <button key={one.name} type="button" className="rs-btn rs-btn-sm" disabled={busy} onClick={() => void letIn(one.name)}>{`Let ${roomName} use ${nameOf(one)}`}</button>)}</>}
		</span>
	);
}
