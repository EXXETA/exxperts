import { useEffect, useRef, useState } from "react";
import { fetchJson } from "../api";
import { AiProfileRowMenu } from "./ai-profile-switcher";
import { confirmDialog } from "./confirm-dialog";
import { FolderIcon, PlusIcon, TrashIcon } from "./icons";
import { PaneFoot, PaneHeader } from "./pane-header";
import { useEscapeKey } from "./use-escape-key";
import type { PersistentAgentStatus } from "../types";
import { plural, said } from "../words";

type Home = { dir: string; canMove: boolean; reason?: string };
type Plan = { dir: string; mode: "migrate" | "adopt"; moving: string[]; /** Whether a room has a Linux computer, which a move leaves behind. */ linux?: boolean };

/** A profile with no name of its own: the one exxperts starts with. */
const STANDARD = "Standard profile";
/** A data folder brings connectors and AI sign-ins, and either can be a program that exxperts starts. */
export const OWN_FOLDER_ONLY = "Go on only if the folder is your own: one from somebody else can run programs on this computer.";

function Initial({ name }: { name: string }) {
	return <span className="profile-initial" aria-hidden="true">{[...name.trim()][0]?.toLocaleUpperCase() ?? ""}</span>;
}

const PROFILES_LINE = "Keep work and private apart. Each profile has its own rooms and memory.";

/** Settings, Privacy and data, Profiles: who is in use, the others to switch to, and a line for a new one once it is asked for. */
export function ProfilesList({ active, profiles, home, busy, problem, onSwitch, onDelete, draft, onDraft, creating, createProblem, onCreate, move }: {
	active: string | null;
	profiles: ReadonlyArray<{ name: string }>;
	home?: Home;
	busy: boolean;
	problem: string | null;
	onSwitch: (name: string | null) => void;
	onDelete: (name: string) => void;
	draft: string;
	onDraft: (name: string) => void;
	creating: boolean;
	createProblem: string | null;
	/** Whether it was made. */
	onCreate: () => Promise<boolean>;
	move: { plan: Plan | null; busy: boolean; problem: string | null; typing: boolean; typed: string; onTyped: (dir: string) => void; onCheck: () => void; onPick: () => void; onApply: () => void; onDrop: () => void };
}) {
	const [adding, setAdding] = useState(false);
	const [menu, setMenu] = useState<string | null>(null);
	const anchor = useRef<HTMLElement | null>(null);
	const asked = useRef<Plan | null>(null);
	useEscapeKey(() => setMenu(null), menu !== null);
	const stop = () => { setAdding(false); onDraft(""); };
	useEscapeKey(stop, adding && menu === null);
	const { plan } = move;
	useEffect(() => {
		if (!plan || asked.current === plan) return;
		asked.current = plan;
		void confirmDialog({
			title: plan.mode === "migrate" ? "Move your data folder?" : "Use the data in this folder?",
			body: plan.mode === "migrate"
				? `${plan.moving.length > 0 ? `${plan.moving.join(", ")} move to “${plan.dir}”.` : `“${plan.dir}” becomes the new data folder.`} Your profiles stay as they are.${plan.linux ? " Rooms with a Linux computer of their own download it again there, without the programs they had installed." : ""}`
				: `“${plan.dir}” already holds exxperts data. What you see right now stays behind, unchanged, at “${home?.dir}”: nothing is moved or merged. ${OWN_FOLDER_ONLY}`,
			confirmLabel: plan.mode === "migrate" ? "Move and reload" : "Use it and reload",
			cancelLabel: "Cancel",
		}).then((ok) => (ok ? move.onApply() : move.onDrop()));
	});
	const askSwitch = async (name: string | null) => {
		const temporary = (await fetchJson<PersistentAgentStatus[]>("/api/persistent-agents").catch(() => [])).filter((room) => room.temporary).length;
		if (await confirmDialog({ title: `Switch to ${name ?? STANDARD}?`, body: temporary === 0 ? "exxperts reloads and shows that profile." : temporary === 1 ? "exxperts reloads and shows that profile. Your temporary chat is deleted with its files." : "exxperts reloads and shows that profile. Your temporary chats are deleted with their files.", confirmLabel: "Switch", cancelLabel: "Cancel" })) onSwitch(name);
	};
	const askDelete = async (name: string) => {
		setMenu(null);
		const { files } = await fetchJson<{ files: { files: number; more: boolean } | null }>(`/api/settings/state-profile/files?name=${encodeURIComponent(name)}`).catch(() => ({ files: null }));
		const theirs = files?.files === 0 ? "" : ` ${!files || files.more ? "The files its rooms keep in exxperts go too." : plural(files.files, "The {n} file its rooms keep in exxperts goes too.|The {n} files its rooms keep in exxperts go too.")} Folders you chose stay.`;
		if (await confirmDialog({ title: `Delete ${name}?`, body: `Its rooms, memory and sign-ins are deleted from this computer, forever.${theirs}`, confirmLabel: "Delete profile", cancelLabel: "Cancel", danger: true })) onDelete(name);
	};
	const create = async () => { if (await onCreate()) setAdding(false); };
	// Every row keeps the menu's place once one has a menu, so the buttons stand under each other.
	const moreSlot = profiles.length > 0 && <span className="profile-more-slot" />;
	const others = [...(active === null ? [] : [null]), ...profiles.map(({ name }) => name)];
	return (
		<>
			<PaneHeader title="Profiles" actions={!adding && <button type="button" className="rs-btn" onClick={() => setAdding(true)}><PlusIcon size={14} /> New profile</button>} />
			<div className="settings-rows profile-rows">
				<div className="settings-row">
					<Initial name={active ?? STANDARD} />
					<span className="settings-row-main settings-row-label">{active ?? STANDARD}</span>
					<span className="profile-in-use">In use</span>
					{moreSlot}
				</div>
				{others.map((name) => (
					<div key={name ?? ""} className="settings-row">
						<Initial name={name ?? STANDARD} />
						<span className="settings-row-main settings-row-label">{name ?? STANDARD}</span>
						<button type="button" className="rs-btn" disabled={busy} aria-label={`Switch to ${name ?? STANDARD}`} onClick={() => void askSwitch(name)}>Switch</button>
						{name === null ? moreSlot : (
							<button type="button" className="rs-btn rs-btn-icon rs-btn-sm ai-profile-menu-btn" disabled={busy} aria-haspopup="menu" aria-expanded={menu === name} aria-label={`More for ${name}`} onClick={(event) => { anchor.current = event.currentTarget; setMenu((open) => (open === name ? null : name)); }}>···</button>
						)}
						{menu === name && name !== null && (
							<AiProfileRowMenu anchorRef={anchor} onDismiss={() => setMenu(null)}>
								<button type="button" className="danger" role="menuitem" onClick={() => void askDelete(name)}><TrashIcon />Delete</button>
							</AiProfileRowMenu>
						)}
					</div>
				))}
				{adding && (
					<div className="settings-row">
						<Initial name={draft} />
						<span className="settings-row-main">
							<input className="launcher-path-input" type="text" autoFocus value={draft} placeholder="Name" aria-label="Name of the new profile" aria-invalid={createProblem ? true : undefined} readOnly={creating} onChange={(event) => onDraft(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter" && !creating) void create(); }} />
							{createProblem && <span className="settings-row-sub workspaces-error" role="alert">{createProblem}</span>}
						</span>
						<button type="button" className="rs-btn rs-btn-primary" disabled={creating} onClick={() => void create()}>Create</button>
						<button type="button" className="rs-btn" disabled={creating} onClick={stop}>Cancel</button>
					</div>
				)}
			</div>
			<PaneFoot>{PROFILES_LINE}</PaneFoot>
			{problem && <div className="workspaces-error archived-rooms-note" role="alert">{problem}</div>}
			{home && (
				<div className="profile-folder settings-rows"><div className="settings-row">
					<span className="profile-folder-mark" aria-hidden="true"><FolderIcon size={18} /></span>
					<span className="settings-row-main">
						<span className="settings-row-label">Data folder</span>
						<span className="settings-row-sub profile-folder-name">{home.dir}</span>
						{!home.canMove && home.reason && <span className="settings-row-sub profile-folder-reason">{said(home.reason)}</span>}
					</span>
					{home.canMove && !move.typing && <button type="button" className="rs-btn" disabled={move.busy} onClick={move.onPick}>Move</button>}
				</div></div>
			)}
			{home && move.typing && !plan && (
				<div className="profile-folder">
					<input className="launcher-path-input" type="text" autoFocus value={move.typed} placeholder="Where the new folder is" aria-label="Where the new data folder is" disabled={move.busy} onChange={(event) => move.onTyped(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter" && move.typed.trim()) move.onCheck(); }} />
					<button type="button" className="rs-btn" disabled={move.busy || !move.typed.trim()} onClick={move.onCheck}>Move</button>
				</div>
			)}
			{move.problem && <div className="workspaces-error archived-rooms-note" role="alert">{move.problem}</div>}
		</>
	);
}
