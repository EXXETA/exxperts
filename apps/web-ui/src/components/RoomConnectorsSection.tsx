import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { PersistentAgentStatus } from "../types";
import { fetchPersistentRoomMcpConnectors, updatePersistentRoomMcpConnector, type PersistentRoomMcpConnectorsResponse } from "../persistent-room-management-api";
import { McpRequestError, type McpConnectorStatus } from "../mcp-api";
import { accountOfConnector, keepRoomConnectors, keptConnectorList, keptRoomConnectors, readConnectorList } from "../connectors-list-kept";
import { fetchRemoteClientContext, SHARED_SERVER_ADMIN_LINE, showsComputerOnlyControls, useRemoteClientContext } from "../remote-client-context";
import { CONNECTOR_WORDS, connectorRowState, type DotLook, importedFrom, lineText, nameBesideAccount, rowLook, shownName, wentWrongLine } from "../connector-rows";
import { CONNECTOR_REQUEST_LINES, isValidMcpConnectorName } from "../../../web-server/src/connector-form";
import { PaneHeader } from "./pane-header";
import { CONNECTORS_EACH_TOOL_LINE, CONNECTORS_WITHOUT_ASKING_LINE } from "../../../web-server/src/room-box/card-text";
import { ConnectorAvatar, markOf } from "./connector-page";
import { connectFor, everydayAppsChanged, onEverydayAppsChanged } from "../everyday-apps/connect-store";
import { EverydayApps, moreAppsLine, MoreAppsRow } from "../everyday-apps/everyday-section";
import { EVERYDAY_ALWAYS_ASKS } from "../everyday-apps/words";
import { useRoomReadOnly } from "../room-read-only";
import { aboutOf, ConnectorsPage, type ConnectorsPageStart, useReadAgainWhenBack } from "./ConnectorsPage";
import { type AddsToRoom, addInRoomLead, AddsToRoomContext, notOnInRoomLine, onInRoomLine } from "../in-room-adding";
import { shownRoomName } from "../../../web-server/src/room-name";
import { said } from "../words";

/** The control the keyboard goes to once a change is drawn: a connector's switch or Remove, or the old answer's Remove now at that place in their list. */
type Refocus = { connector: string } | { oldAnswer: number; connector: string };

/**
 * A room's settings, Connectors: every connector added in Settings, in
 * Settings' order, with a switch each, and any the room has on that has since
 * been removed. Changes apply to a running conversation from the room's next
 * reply on; a new room starts with none on. Adding one, which the list's last
 * row leads to, and a connector's own page open in the list's place and lead
 * back to it: what is added here is switched on here (in-room-adding.ts).
 */
export function RoomConnectorsSection({ status, onOpenRoom }: { status: PersistentAgentStatus; /** From a connector's page to another room that uses it. */ onOpenRoom?: (roomId: string) => void }) {
	// The room's connectors, and Settings' list for their rows' detail: as last read until this opening's read is in.
	const [room, setRoom] = useState(() => keptRoomConnectors(status.id));
	const [list, setList] = useState(keptConnectorList);
	const granted = room?.granted ?? null;
	const configured = room?.configuredConnectors ?? null;
	const displayNames: Record<string, string> = room?.displayNames ?? NONE;
	const allowedTools: NonNullable<PersistentRoomMcpConnectorsResponse["allowedTools"]> = room?.allowedTools ?? NONE;
	const asksNothing = room?.asksNothing === true;
	const globalServers = useMemo(() => new Map((list?.servers ?? []).map((server) => [server.name, server] as const)), [list]);
	// The connector, or the connector and tool, a change waits on.
	const [busyName, setBusyName] = useState<string | null>(null);
	const [error, setError] = useState<string | null>(null);
	// Why the room's connectors couldn't be read: an archived room, or anything else, which Try again reads again.
	const [loadFailure, setLoadFailure] = useState<"archived" | "failed" | null>(null);
	const [readCount, setReadCount] = useState(0);
	// Counts the pane's reads and changes, so a read started before a later one never shows over it.
	const latest = useRef(0);
	// Whether the server has answered since the pane opened: before that the list is the kept one.
	const answered = useRef(false);
	const rowsRef = useRef<HTMLDivElement>(null);
	const remoteClient = useRemoteClientContext();
	const remote = remoteClient.remote;
	const readOnly = useRoomReadOnly();
	const words = CONNECTOR_WORDS.room;
	const idBase = useId();
	const sectionRef = useRef<HTMLDivElement>(null);
	const [refocus, setRefocus] = useState<Refocus | null>(null);
	useEffect(() => {
		if (refocus === null) return;
		const section = sectionRef.current;
		const answers = Array.from(section?.querySelectorAll<HTMLButtonElement>(".room-connector-answer button") ?? []);
		const row = Array.from(section?.querySelectorAll<HTMLElement>(".room-skills-row") ?? []).find((element) => element.dataset.connector === refocus.connector);
		(("oldAnswer" in refocus ? answers[refocus.oldAnswer] : undefined) ?? row?.querySelector<HTMLElement>(".room-skills-row-actions :is(input, button)"))?.focus();
		setRefocus(null);
	}, [refocus, granted, allowedTools, busyName]);
	// A refused change's strip comes into view, after the focus has gone back: the press may be far down the page.
	const errorRef = useRef<HTMLDivElement>(null);
	useEffect(() => {
		if (error && refocus === null) errorRef.current?.scrollIntoView({ block: "nearest" });
	}, [error, refocus]);

	useEffect(() => {
		let cancelled = false;
		// The opening read takes the same turn as a read on coming back: a slow answer never replaces a newer one.
		const mine = ++latest.current;
		answered.current = false;
		setRoom(keptRoomConnectors(status.id));
		setError(null);
		setLoadFailure(null);
		// The connector status only adds detail to the rows, and the pane works
		// without it. On a shared server only the admin may read it (it shows
		// every connector's address or command line), so it is not asked for.
		const globalStatus = fetchRemoteClientContext()
			.then((context) => (context.sharedServer ? null : readConnectorList()))
			.catch(() => null);
		Promise.all([fetchPersistentRoomMcpConnectors(status.id), globalStatus])
			.then(([read]) => {
				if (cancelled) return;
				// A switch flipped on the kept list has the room's newer answer, but says nothing of the rows' detail.
				setList(keptConnectorList());
				if (latest.current === mine) showRoom(read);
			})
			.catch((e) => {
				if (!cancelled && latest.current === mine) showLoadFailure(e);
			});
		return () => {
			cancelled = true;
		};
	}, [status.id, readCount]);

	// Back in front, the room's connectors and their tool counts are read again in place, unless a change or a read
	// started since. Not while a change is being saved: a read then could have the room from before it and answer after it.
	useReadAgainWhenBack(() => {
		if (busyName !== null) return;
		const mine = ++latest.current;
		// Taking the opening read's place, a failed read says so as the opening read would, so the pane never waits on.
		const opening = !answered.current;
		const globalStatus = fetchRemoteClientContext().then((context) => (context.sharedServer ? null : readConnectorList())).catch(() => null);
		void Promise.all([fetchPersistentRoomMcpConnectors(status.id), globalStatus]).then(([read]) => {
			if (latest.current !== mine) return;
			setLoadFailure(null);
			showRoom(read);
			setList(keptConnectorList());
		}, (e) => {
			if (opening && latest.current === mine) showLoadFailure(e);
		});
	});

	// Connected in the window over this page, and on in this room already.
	const ownChange = useRef(false);
	useEffect(() => onEverydayAppsChanged(() => { 
		if (ownChange.current) return;
		setPage((current) => (current === "add" ? null : current));
		setReadCount((count) => count + 1);
	}), []);

	function showRoom(read: PersistentRoomMcpConnectorsResponse) {
		answered.current = true;
		keepRoomConnectors(status.id, read);
		setRoom(read);
	}

	/** An archived room's connectors can't be changed, so its kept list goes; after any other failure it stays. */
	function showLoadFailure(e: unknown) {
		const archived = refusedAs(e, 410);
		if (archived) {
			keepRoomConnectors(status.id, null);
			setRoom(null);
		}
		setLoadFailure(archived ? "archived" : "failed");
	}

	/** focus: where the keyboard goes once the change is saved, and once it is refused. */
	async function toggle(name: string, action: "grant" | "revoke" | "forget-tool", tool?: string, focus?: { saved: Refocus; refused: Refocus }) {
		const mine = ++latest.current;
		setBusyName(tool === undefined ? name : busyTool(name, tool));
		setError(null);
		// The room read again, unless a change or a read started since.
		const readAgain = () => void fetchPersistentRoomMcpConnectors(status.id).then((read) => {
			if (latest.current === mine) showRoom(read);
		}, (e) => {
			if (latest.current === mine && !answered.current) showLoadFailure(e);
		});
		try {
			showRoom(await updatePersistentRoomMcpConnector(status.id, action, name, tool));
			// A link in the chat behind this window says whether the app is on here.
			ownChange.current = true;
			everydayAppsChanged();
			ownChange.current = false;
			if (focus) setRefocus(focus.saved);
		} catch (e) {
			if (focus) setRefocus(focus.refused);
			// Turning on is refused only for a connector that has gone since the list was read, which reading it again drops.
			const gone = refusedAs(e, 400) && action === "grant";
			// Before the first answer, the change took the opening read's place and brought none of its own.
			if (gone || !answered.current) readAgain();
			if (refusedAs(e, 410)) setError(words.archived);
			// Over remote access the computer refuses every change here, and says so in its own sentence: trying again can't help.
			else if (remote && refusedAs(e, 403)) setError((e as Error).message);
			else setError(said(gone ? CONNECTOR_REQUEST_LINES.noLongerExists : CONNECTOR_REQUEST_LINES.saveFailed));
		} finally {
			setBusyName(null);
		}
	}

	// The room's own answer carries the typed names, so a member who can't read the full status sees them too.
	// A program's line says where it runs; its command stays in the tooltip.
	const targetLine = (server: McpConnectorStatus) => (server.transport === "http" ? server.target : remote ? CONNECTOR_WORDS.status.programRemote : CONNECTOR_WORDS.status.program);
	const shownOf = (name: string) => shownName({ name, displayName: globalServers.get(name)?.displayName ?? displayNames[name] });

	const loaded = granted !== null && configured !== null;
	const nothingYet = loaded && configured.length === 0 && granted.length === 0;
	// Only where a person can add one: on a shared server or a remote device that page cannot add any.
	const canAdd = showsComputerOnlyControls(remoteClient) && !readOnly && loadFailure !== "archived";
	const emptyWay = remoteClient.sharedServer ? SHARED_SERVER_ADMIN_LINE : CONNECTOR_WORDS.setUpOnComputer;
	const toolLine = remoteClient.sharedServer ? "Reading runs freely. Anything else asks you first. This goes by what each connector says about its own tools." : asksNothing ? CONNECTORS_WITHOUT_ASKING_LINE : CONNECTORS_EACH_TOOL_LINE;
	// Only at the computer itself can a person choose what each connector may do: a phone or a shared server reads how each goes.
	const choosesInSettings = showsComputerOnlyControls(remoteClient) && !asksNothing;
	// Nothing above lets one of these through unasked, so it is said beside it.
	const hasEveryday = [...(globalServers?.values() ?? [])].some((server) => server.everyday);

	// Every connector added in Settings, in Settings' order; then any the room has on that has since been removed. A switch never moves its row, nor does opening the list again.
	const lookRows = useMemo(() => {
		if (granted === null || configured === null) return null;
		const on = new Set(granted.map((entry) => entry.name));
		return [...configured.map((name) => ({ name, on: on.has(name), gone: false })), ...granted.filter((entry) => !entry.configured).map((entry) => ({ name: entry.name, on: true, gone: true }))];
	}, [granted, configured]);

	// A page shown in the list's place, in this window: adding a connector, or one's own page.
	const [page, setPage] = useState<ConnectorsPageStart | null>(null);
	const [notice, setNotice] = useState<{ text: string; failed: boolean } | null>(null);
	const roomName = shownRoomName(status.displayName) || status.id;
	useEffect(() => connectFor({ id: status.id, name: roomName }), [status.id, roomName]);
	const adding: AddsToRoom = {
		id: status.id,
		room: roomName,
		added: async (...names) => {
			const on: string[] = [], off: string[] = [];
			let shown: Readonly<Record<string, string>> | undefined;
			// One after another: each saves the same room's settings.
			for (const name of names) {
				const read = await updatePersistentRoomMcpConnector(status.id, "grant", name).then((answer) => answer, () => null);
				if (read) {
					latest.current += 1;
					showRoom(read);
					shown = read.displayNames;
				}
				(read ? on : off).push(name);
			}
			const named = (all: readonly string[]) => all.map((name) => shownName({ name, displayName: shown?.[name] ?? keptConnectorList()?.servers.find((server) => server.name === name)?.displayName }));
			const line = [on.length > 0 ? onInRoomLine(named(on), roomName) : null, off.length > 0 ? notOnInRoomLine(named(off), roomName) : null].filter(Boolean).join(" ");
			setNotice({ text: line, failed: off.length > 0 });
			return line;
		},
		leave: () => {
			setPage(null);
			setReadCount((count) => count + 1);
		},
	};
	const openPage = (to: ConnectorsPageStart) => {
		listTop.current = sectionRef.current?.closest(".settings-dialog-pane")?.scrollTop ?? 0;
		ledFrom.current = to === "add" ? null : to.name;
		setNotice(null);
		setError(null);
		setPage(to);
	};
	// A page in the list's place starts at its top, and the list comes back where it was, with the keys on what led there.
	const listTop = useRef(0);
	const ledFrom = useRef<string | null>(null);
	const pageOpen = page !== null;
	const wasOpen = useRef(false);
	useLayoutEffect(() => {
		if (pageOpen === wasOpen.current) return;
		wasOpen.current = pageOpen;
		const section = sectionRef.current;
		const pane = section?.closest(".settings-dialog-pane");
		if (pane) pane.scrollTop = pageOpen ? 0 : listTop.current;
		if (pageOpen) section?.querySelector<HTMLElement>(".pane-head-back")?.focus({ preventScroll: true });
		else section?.querySelector<HTMLElement>(ledFrom.current !== null ? `[data-opens-connector="${CSS.escape(ledFrom.current)}"]` : ".room-connector-add")?.focus({ preventScroll: true });
	}, [pageOpen]);
	if (page) {
		return (
			<div className="room-skills-section room-connectors-section" ref={sectionRef}>
				<AddsToRoomContext.Provider value={adding}><ConnectorsPage start={page} onOpenRoom={onOpenRoom} /></AddsToRoomContext.Provider>
			</div>
		);
	}

	const rows = lookRows ?? [];
	const oldAnswers = (granted ?? []).flatMap((entry) => (Object.hasOwn(allowedTools, entry.name) ? allowedTools[entry.name] : []).map((answer) => ({ connector: entry.name, ...answer })));
	const renderRow = (row: LookRow, at: number, all: LookRow[]) => {
		const server = globalServers.get(row.name);
		const shown = shownOf(row.name);
		const nameId = `${idBase}-${row.name}-name`;
		const lineId = `${idBase}-${row.name}-line`;
		const badName = !row.gone && !isValidMcpConnectorName(row.name);
		const line = row.gone
			? { text: lineText(words.gone, remote), dot: "err" as const, soft: true }
			: badName
				? { text: words.badName(server ? importedFrom(server) : null), dot: "err" as const, soft: true }
				: server ? lookLine(server, remote) : null;
		const account = accountOfConnector(row.name);
		// One that works says whose it is, or what it is for, as the apps to add under it do. An address is on its own page.
		const about = line || !server ? null : account ?? aboutOf(server) ?? (server.transport === "http" ? null : targetLine(server));
		const said = line || about ? lineId : undefined;
		const named = account !== null && about === account ? `${nameId} ${lineId}` : nameId;
		const text = <>
			<ConnectorAvatar id={server ? markOf(server) : row.name} name={shown} size={28} plug />
			<span className="room-skills-row-main">
				<span id={nameId} className="room-skills-name">{nameBesideAccount(shown, about)}</span>
				{line && (
					<span className={`room-connector-line${line.soft ? " is-broken" : ""}`}>
						{line.dot && <span className={`connector-dot connector-dot-${line.dot}`} aria-hidden="true" />}
						<span id={lineId} className="room-connector-fact" title={line.text}>{line.text}</span>
					</span>
				)}
				{about && <span className="room-connector-line"><span id={lineId} className="room-connector-fact" title={about}>{about}</span></span>}
			</span>
		</>;
		const busy = busyName === row.name;
		const hadFocus = (target: Element) => document.activeElement === target;
		// A Remove that takes its row away hands the keyboard to the row after it, else the one before.
		const neighbour = all[at + 1]?.name ?? all[at - 1]?.name ?? row.name;
		return (
			<div key={row.name} className={`room-skills-row${badName || row.gone ? " is-wrapping" : ""}`} data-connector={row.name}>
				{/* The row up to its switch opens the connector's page, as in Settings. */}
				{canAdd && server
					? <button type="button" className="room-connector-open" aria-labelledby={named} aria-describedby={named === nameId ? said : undefined} data-opens-connector={row.name} onClick={() => openPage({ name: row.name })}>{text}</button>
					: <div className="room-connector-open">{text}</div>}
				{!badName && (
					<div className="room-skills-row-actions">
						{row.gone
							? !readOnly && <button type="button" className="rs-btn rs-btn-sm" disabled={busy} title={words.removeGoneTitle} aria-describedby={line ? lineId : undefined} onClick={(e) => void toggle(row.name, "revoke", undefined, hadFocus(e.currentTarget) ? { saved: { connector: neighbour }, refused: { connector: row.name } } : undefined)}>{busy ? "Removing…" : "Remove"}</button>
							: <label className="room-connector-switch">
								<input
									className="workspaces-tool-switch"
									data-look-only=""
									type="checkbox"
									role="switch"
									checked={busy ? !row.on : row.on}
									disabled={readOnly || busy}
									aria-labelledby={named}
									aria-describedby={named === nameId ? said : undefined}
									onChange={(e) => void toggle(row.name, row.on ? "revoke" : "grant", undefined, hadFocus(e.currentTarget) ? { saved: { connector: row.name }, refused: { connector: row.name } } : undefined)}
								/>
							</label>}
					</div>
				)}
			</div>
		);
	};
	const moreApps = <MoreAppsRow className="room-connector-add" line={moreAppsLine(list?.servers ?? null)} onOpen={() => openPage("add")} opens="page" />;
	// Under the rows, what holds for all of them. Not in an archived room, whose switches can't be used.
	const footLine = loadFailure === "archived" ? null : readOnly ? toolLine : hasEveryday && !remoteClient.sharedServer ? (choosesInSettings ? EVERYDAY_ALWAYS_ASKS : `${toolLine.replace(/\.$/, "")}. ${EVERYDAY_ALWAYS_ASKS}`) : choosesInSettings ? "In Settings you choose what each may do without asking" : toolLine;
	return (
		<div className="room-skills-section room-connectors-section" ref={sectionRef}>
			<PaneHeader title="Connectors" />
			{nothingYet && loadFailure !== "archived" && !canAdd && <p className="cli-note">{`${CONNECTOR_WORDS.noneYet}${!readOnly && (remoteClient.sharedServer || remote) ? ` ${emptyWay}` : ""}`}</p>}
			{notice && <p className={notice.failed ? "checkpoint-proposal-error" : "added-in-room"} role={notice.failed ? "alert" : "status"}>{notice.text}</p>}
			{loadFailure === "archived" && <div className="checkpoint-proposal-error is-archived">{words.archived}</div>}
			{loadFailure === "failed" && (
				<div className="checkpoint-proposal-error connector-load-error">
					<span>{words.loadFailed}</span>
					<button type="button" className="rs-btn rs-btn-sm" onClick={() => setReadCount((count) => count + 1)}>{CONNECTOR_WORDS.loadAgain}</button>
				</div>
			)}
			{!loaded && loadFailure === null && <p className="ai-setup-copy loads-late">Loading connectors…</p>}
			{loaded && rows.length > 0 && (
				<>
					{error && <div ref={errorRef} className="checkpoint-proposal-error" role="alert">{error}</div>}
					<div className="room-connector-groups" ref={rowsRef}>
						<div className="room-connector-group">
							<div className={canAdd ? "connector-card" : undefined}>
								<div className="room-skills-rows">{rows.map(renderRow)}</div>
								{canAdd && moreApps}
							</div>
							{footLine && <p className="connector-foot-line">{footLine}</p>}
						</div>
						{oldAnswers.length > 0 && (
							<div className="room-connector-group">
								<h3 className="room-connector-group-title">{words.allowedHereTitle}</h3>
								<div className="room-skills-rows room-connector-answers">
									{oldAnswers.map(({ connector, tool, shown }, at) => {
										const busy = busyName === busyTool(connector, tool);
										return (
											<div key={busyTool(connector, tool)} className="room-connector-answer">
												<span className="room-connector-answer-text"><span className="room-connector-tool">{shown}</span><span className="room-connector-of">{shownOf(connector)}</span></span>
												{!remote && !readOnly && (
													<button type="button" className="rs-btn rs-btn-sm" disabled={busy} aria-label={`Remove ${shown}`} onClick={(e) => void toggle(connector, "forget-tool", tool, document.activeElement === e.currentTarget ? { saved: { oldAnswer: at, connector }, refused: { oldAnswer: at, connector } } : undefined)}>
														{busy ? "Removing…" : "Remove"}
													</button>
												)}
											</div>
										);
									})}
								</div>
							</div>
						)}
					</div>
				</>
			)}
			{nothingYet && canAdd && <EverydayApps more={moreApps} foot={addInRoomLead(roomName)} />}
		</div>
	);
}

const NONE: Record<string, never> = {};

/** What a Remove under a connector waits on: a name can't hold a line break, so it never meets a connector's own. */
const busyTool = (name: string, tool: string) => `${name}\n${tool}`;

/** A connector as a room lists it: on or off here, or on here and since removed from the app. */
interface LookRow {
	name: string;
	on: boolean;
	gone: boolean;
}

/**
 * A row's second line, from the state the connectors'
 * list reads: none for a healthy one; one that needs a sign-in its state; a
 * broken one what went wrong. It says the same
 * whether the row's switch is on or off, so a switch flipped moves nothing.
 */
function lookLine(server: McpConnectorStatus, remote: boolean): { text: string; dot: DotLook | null; soft: boolean } | null {
	const state = connectorRowState(server, server.lastCheck, null);
	const look = rowLook(state);
	if (state.kind === "not-connected" || state.kind === "needs-reconnecting") return { text: look.status, dot: look.dot, soft: look.broken };
	if (look.broken) return { text: wentWrongLine(server, state, remote)?.line.fact ?? look.status, dot: look.dot, soft: true };
	return null;
}

/** A refusal with one of these statuses: 410, the room is archived; 400 on turning one on, the connector is gone. */
const refusedAs = (e: unknown, status: number) => e instanceof McpRequestError && e.status === status;
