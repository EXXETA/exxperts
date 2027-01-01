import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { fetchMcpConnectorsStatus, type McpConnectorStatus } from "../mcp-api";
import { updatePersistentRoomMcpConnector, updatePersistentRoomSkillSetting } from "../persistent-room-management-api";
import { PLUGIN_WORDS as WORDS, pluginHolds } from "../plugin-words";
import { type AddedPlugin, type FoundPlugin, type PluginElsewhere, removePlugin } from "../plugins-api";
import { fetchSkills, type SkillListItem } from "../skills-api";
import { scanRepo } from "../skills-repo-api";
import { type ChosenRoom, ChooseRooms, SwitchFailed } from "./choose-rooms";
import { confirmDialog } from "./confirm-dialog";
import { ChevronDownIcon } from "./icons";
import { GroupHeader, PaneBack, PaneFoot, PaneHeader } from "./pane-header";
import { RoomNames } from "./settings-marks";
import { formatSkillDate } from "./skill-detail";
import { SkillTile } from "./skill-tile";

/** From this many on, a list of plugins has a box to find one by its name. */
const WANTS_FILTER = 10;

/** What a repository or a file holds: a row each, which opens its look. One that lies in another repository opens that one. */
export function FoundPlugins({ plugins, elsewhere, source, disabled, onOpen, onElsewhere }: { plugins: readonly FoundPlugin[]; elsewhere: readonly PluginElsewhere[]; source: string; disabled?: boolean; onOpen: (name: string) => void; onElsewhere?: (address: string) => void }) {
	const [query, setQuery] = useState("");
	const all = plugins.length + elsewhere.length;
	const asked = query.trim().toLowerCase();
	const fits = (one: { title: string; name: string; description: string | null }) => !asked || `${one.title} ${one.name} ${one.description ?? ""}`.toLowerCase().includes(asked);
	const here = plugins.filter(fits), away = elsewhere.filter(fits);
	const row = (key: string, title: string, lines: ReadonlyArray<string | null>, end: ReactNode, onClick: () => void) => (
		<button type="button" className="skill-import-option" key={key} disabled={disabled} onClick={onClick}>
			<span className="skill-import-option-main">
				<span className="skill-import-option-name"><span className="skill-import-option-name-text">{title}</span>{end}</span>
				{lines.filter(Boolean).map((line) => <span className="skill-import-option-desc" title={line!} key={line}>{line}</span>)}
			</span>
			<span className="skill-import-chevron" aria-hidden="true"><ChevronDownIcon size={16} /></span>
		</button>
	);
	return (
		<div className="skill-import-found plugin-found">
			<div className="skill-import-found-count">{WORDS.foundIn(all, source)}</div>
			{all >= WANTS_FILTER && <input type="search" className="skill-import-url plugin-filter" value={query} placeholder={WORDS.filter} aria-label={WORDS.filter} onChange={(e) => setQuery(e.target.value)} />}
			{here.length + away.length === 0 ? <p className="cli-note" role="status">{WORDS.noneNamed}</p> : (
				<div className="skill-import-rows">
					{here.map((one) => row(one.name, one.title, [pluginHolds(one.skills, one.connectors), one.description], one.added && <span className="skill-import-option-added">{WORDS.added}</span>, () => onOpen(one.name)))}
					{onElsewhere && away.map((one) => row(`elsewhere ${one.name}`, one.title, [WORDS.elsewhere, one.description], null, () => onElsewhere(one.address)))}
				</div>
			)}
		</div>
	);
}

/** The plugins that are added, above the skills they brought. */
export function AddedPlugins({ plugins, onOpen }: { plugins: readonly AddedPlugin[]; onOpen: (plugin: AddedPlugin) => void }) {
	if (plugins.length === 0) return null;
	return (
		<div className="settings-group plugin-added">
			<GroupHeader kicker={WORDS.kicker} />
			<div className="settings-rows">
				{plugins.map((plugin) => (
					<button type="button" className="settings-row settings-page-row" key={plugin.id} data-opens={plugin.id} onClick={() => onOpen(plugin)}>
						<SkillTile name={plugin.title} description={plugin.description} />
						<span className="settings-row-main">
							<span className="settings-row-label">{plugin.title}</span>
							<span className="settings-row-sub">{pluginHolds(plugin.skills.length, plugin.connectors.length)}</span>
						</span>
						<span className="settings-page-row-end"><span className="disclosure-chevron" aria-hidden="true" /></span>
					</button>
				))}
			</div>
		</div>
	);
}

/** The rooms that have any part of it on, each with how much where it isn't all. */
function roomsWithAny(plugin: AddedPlugin, skills: readonly SkillListItem[], servers: readonly McpConnectorStatus[]): ChosenRoom[] {
	const parts = [...plugin.skills.map((name) => skills.find((one) => one.name === name)?.rooms ?? []), ...plugin.connectors.map(({ name }) => (servers.find((one) => one.name === name)?.usedIn ?? []).map((room) => ({ id: room.id, name: room.name })))];
	const on = new Map<string, { room: ChosenRoom; count: number }>();
	for (const room of parts.flat()) on.set(room.id, { room, count: (on.get(room.id)?.count ?? 0) + 1 });
	return [...on.values()].map(({ room, count }) => (count < parts.length ? { id: room.id, name: room.name, part: WORDS.partOn(count, parts.length) } : { id: room.id, name: room.name }));
}

/** All of a plugin's parts switched on or off in a room; the names of those that couldn't be. */
export async function switchPlugin(roomId: string, parts: { skills: readonly string[]; connectors: readonly string[] }, on: boolean): Promise<string[]> {
	const failed: string[] = [];
	// One after another: each saves the same room's settings.
	for (const name of parts.skills) await updatePersistentRoomSkillSetting(roomId, on ? "enable" : "disable", name).catch(() => { failed.push(name); });
	for (const name of parts.connectors) await updatePersistentRoomMcpConnector(roomId, on ? "grant" : "revoke", name).catch(() => { failed.push(name); });
	return failed;
}

/** A plugin's own page: its rooms at once, its parts, a newer version, and Remove. */
export function PluginPage({ plugin, notice, onBack, onSkill, onConnector, onNewer, onRemoved }: { plugin: AddedPlugin; notice: string | null; onBack: () => void; onSkill: (name: string) => void; /** Opens a connector's own page, where it is signed in to. */ onConnector?: (name: string) => void; onNewer: (token: string) => void; onRemoved: (notice: string) => void }) {
	const [skills, setSkills] = useState<readonly SkillListItem[]>([]);
	const [servers, setServers] = useState<readonly McpConnectorStatus[]>([]);
	const [busy, setBusy] = useState<"looking" | "removing" | null>(null);
	const [error, setError] = useState<string | null>(null);
	const read = useCallback(async () => {
		const [library, status] = await Promise.all([plugin.skills.length > 0 ? fetchSkills().catch(() => null) : null, plugin.connectors.length > 0 ? fetchMcpConnectorsStatus().catch(() => null) : null]);
		if (library) setSkills(library);
		if (status) setServers(status.servers);
	}, [plugin]);
	useEffect(() => { void read(); }, [read]);
	const root = useRef<HTMLDivElement>(null);
	useEffect(() => { const pane = root.current?.closest(".settings-dialog-pane"); if (pane) pane.scrollTop = 0; }, [plugin]);
	const rooms = roomsWithAny(plugin, skills, servers);
	const shownName = (name: string) => plugin.connectors.find((one) => one.name === name)?.shown ?? skills.find((one) => one.name === name)?.displayName ?? name;

	async function look() {
		setBusy("looking");
		setError(null);
		try {
			const scan = await scanRepo(plugin.repository!);
			if (scan.plugins?.some((one) => one.name === plugin.name)) return onNewer(scan.token);
			setError(WORDS.gone(plugin.title));
		} catch (e) {
			setError((e as Error).message);
		} finally {
			setBusy(null);
		}
	}
	async function remove() {
		if (!(await confirmDialog(WORDS.removeQuestion(plugin.title, plugin.changed.map(shownName))))) return;
		setBusy("removing");
		setError(null);
		try {
			const { kept } = await removePlugin(plugin.id);
			onRemoved(WORDS.removed(plugin.title, kept.map(shownName)));
		} catch (e) {
			setError((e as Error).message);
			setBusy(null);
		}
	}
	const part = (key: string, name: string, onOpen: (() => void) | undefined, sub?: string) => (
		<button type="button" className="settings-row settings-page-row" key={key} disabled={!onOpen} onClick={onOpen}>
			<span className="settings-row-main"><span className="settings-row-label">{name}</span>{sub && <span className="settings-row-sub plugin-part-line">{sub}</span>}</span>
			<span className="settings-page-row-end"><span className="disclosure-chevron" aria-hidden="true" /></span>
		</button>
	);
	return (
		<div className="skill-detail plugin-page" ref={root}>
			<PaneHeader back={<PaneBack aria-label={WORDS.back} onClick={onBack} />} tile={<SkillTile name={plugin.title} description={plugin.description} />} title={plugin.title} />
			{notice && <p className="cli-note skill-message skill-message-done" role="status">{notice}</p>}
			{error && <div className="checkpoint-proposal-error skill-message skill-message-failed" role="alert">{error}</div>}
			<div className="settings-group">
				<div className="settings-rows">
					{plugin.description && (
						<div className="settings-row skill-does">
							<span className="settings-row-label">{WORDS.does}</span>
							<span className="settings-row-value skill-fact-value">{plugin.description}</span>
						</div>
					)}
					<div className="settings-row">
						<span className="settings-row-label">{WORDS.usedIn}</span>
						<div className="settings-row-value skill-fact-value">
							{rooms.length === 0 ? <span>{WORDS.noRoom}</span> : <RoomNames rooms={rooms} />}
							<ChooseRooms what={plugin.title} rooms={rooms} onSwitch={async (room, on) => {
								const failed = await switchPlugin(room.id, { skills: plugin.skills, connectors: plugin.connectors.map(({ name }) => name) }, on);
								await read();
								if (failed.length > 0) throw new SwitchFailed(WORDS.notSwitched(room.name, failed.map(shownName), on));
							}} />
						</div>
					</div>
					<div className="settings-row">
						<span className="settings-row-label">{WORDS.from}</span>
						<span className="settings-row-value skill-fact-value">{plugin.repository?.replace(/^https:\/\//, "") ?? WORDS.aFile}</span>
					</div>
					<div className="settings-row">
						<span className="settings-row-label">{WORDS.addedOn}</span>
						<span className="settings-row-value skill-fact-value">{formatSkillDate(plugin.addedAt)}</span>
					</div>
					{(plugin.version || plugin.author) && (
						<div className="settings-row">
							<span className="settings-row-label">{plugin.version ? WORDS.versionLabel : WORDS.madeBy}</span>
							<span className="settings-row-value skill-fact-value">{plugin.version ? WORDS.versionBy(plugin.version, plugin.author) : plugin.author}</span>
						</div>
					)}
				</div>
				<PaneFoot>{WORDS.roomsLine}</PaneFoot>
			</div>
			{plugin.connectors.length > 0 && (
				<div className="settings-group">
					<GroupHeader kicker={WORDS.connectors} />
					<div className="settings-rows">{plugin.connectors.map(({ name, shown }) => part(name, shown, onConnector && (() => onConnector(name))))}</div>
				</div>
			)}
			{plugin.skills.length > 0 && (
				<div className="settings-group">
					<GroupHeader kicker={WORDS.skills} />
					<div className="settings-rows">{plugin.skills.map((name) => { const skill = skills.find((one) => one.name === name); return part(name, skill?.displayName || name, () => onSkill(name), skill?.description); })}</div>
				</div>
			)}
			<div className="settings-group">
				<div className="settings-rows">
					<div className="settings-row">
						<div className="settings-row-main"><span className="settings-row-label">{WORDS.newerLabel}</span><span className="settings-row-sub">{plugin.repository ? WORDS.newerLine : WORDS.newerFileLine}</span></div>
						{plugin.repository && <button type="button" className="rs-btn" disabled={busy !== null} onClick={() => void look()}>{busy === "looking" ? WORDS.looking : WORDS.look}</button>}
					</div>
					<div className="settings-row">
						<div className="settings-row-main"><span className="settings-row-label">{WORDS.remove}</span><span className="settings-row-sub">{WORDS.removeLine(plugin.changed)}</span></div>
						<button type="button" className="rs-btn rs-btn-danger rs-btn-danger-soft" disabled={busy !== null} onClick={() => void remove()}>{busy === "removing" ? WORDS.removing : WORDS.removeIt}</button>
					</div>
				</div>
			</div>
		</div>
	);
}
