import { useKeptState, waitingWhile, withinOpeningLimit } from "./kept-state";
import { useEffect, useState, type ReactNode } from "react";
import { apiFetch, fetchJson } from "../api";
import { chooseSystemFolder } from "../persistent-room-workspace-api";
import { useSettingsLookNext } from "../settings-look";
import { PaneHeader } from "./pane-header";
import { ProfilesList } from "./profiles-list";

/**
 * Data profiles: which ~/.exxperts state tree this computer runs: rooms,
 * agents, history, wallet, memory, all of it. One person's private setup and
 * a curated demo can live side by side and never touch each other.
 *
 * Switching is deliberately heavy: the server exits and the launcher (or the
 * desktop shell) swaps the directories while nothing has them open, then
 * starts the server again on the other tree. So the switch button asks twice,
 * and once the POST is away this pane goes terminal. The tab it lives in is
 * about to lose its session, because the sign-in token belongs to the profile.
 *
 * A failed network reply on that one POST is not an error: the server may be
 * gone before the answer flushes, and gone is exactly what was asked for.
 * Only a refusal the server itself sent (a 409 with its reason) renders as one.
 *
 * Deleting asks twice like the rooms' danger zone does. The standard profile
 * IS ~/.exxperts: it has no name, never moves, and can never be deleted.
 * It is not addressable by the delete route at all.
 */

/** Where the whole state family lives, and whether the in-app move is available. */
type StateHomeInfo = { dir: string; defaultDir: string; source: "env" | "setting" | "default"; canMove: boolean; reason?: string };

/** active null = the standard ~/.exxperts profile; profiles excludes it. */
type StateProfilePayload = { active: string | null; profiles: Array<{ name: string }>; home?: StateHomeInfo };

/** What a home move would do; "adopt" = the target already holds exxperts data and is used as-is. */
type MovePlan = { dir: string; mode: "migrate" | "adopt"; moving: string[] };

/** One armed action at a time; name null addresses the standard profile. */
type Armed = { kind: "switch" | "delete"; name: string | null } | null;

/** Terminal restart states: a profile switch, or a move of the whole data home. */
type Restarting = { kind: "switch"; name: string | null; signInPath: string | null } | { kind: "home"; dir: string; signInPath: string | null };

/**
 * A path in two parts for the new look's middle cut: the head, which gives
 * way with "…", and the last two parts, kept whole. Either separator counts.
 */
function pathEnds(dir: string): [string, string] {
	const marks = [...dir.matchAll(/[\\/](?=[^\\/])/g)].map((match) => match.index);
	const at = marks.length >= 2 ? marks[marks.length - 2] : 0;
	return [dir.slice(0, at), dir.slice(at)];
}

/**
 * The data folder's path: whole as text in the old look; in the new, cut in
 * the middle on screen and whole to a screen reader and in a selection. The
 * two halves draw their words from `data-text`, so the only words to select
 * and copy are the whole path.
 */
function DataFolderPath({ dir }: { dir: string }) {
	const lookNext = useSettingsLookNext();
	if (!lookNext) return <code className="settings-chip" title={dir}>{dir}</code>;
	const [head, tail] = pathEnds(dir);
	return (
		<code className="settings-chip" title={dir}>
			<span className="sr-only">{dir}</span>
			<span className="state-profile-path-head" aria-hidden="true" data-text={head} />
			<span className="state-profile-path-tail" aria-hidden="true" data-text={tail} />
		</code>
	);
}

/** The Profiles page. The old look names it over every state; the new one's name comes with each state. */
export function StateProfileSection() {
	const lookNext = useSettingsLookNext();
	if (lookNext) return <ProfilesPage />;
	return (
		<>
			<PaneHeader title="Profiles" line="A profile is everything exxperts holds: rooms, history, usage, memory. One is loaded at a time; switching reloads the app." />
			<ProfilesPage />
		</>
	);
}

function ProfilesPage() {
	const lookNext = useSettingsLookNext();
	const [payload, setPayload] = useKeptState<StateProfilePayload | null>("state-profile-section.tsx", null);
	const [loading, setLoading] = useState(true);
	const [loadError, setLoadError] = useState<string | null>(null);
	const [armed, setArmed] = useState<Armed>(null);
	/** Terminal: a restart is running; this page follows it into the new session. */
	const [restarting, setRestarting] = useState<Restarting | null>(null);
	const [busy, setBusy] = useState(false);
	const [createError, setCreateError] = useState<string | null>(null);
	const [listError, setListError] = useState<string | null>(null);
	const [draft, setDraft] = useState("");
	const [creating, setCreating] = useState(false);
	const [movePlan, setMovePlan] = useState<MovePlan | null>(null);
	const [moveError, setMoveError] = useState<string | null>(null);
	const [moveBusy, setMoveBusy] = useState(false);
	const [manualVisible, setManualVisible] = useState(false);
	const [manualDir, setManualDir] = useState("");

	async function load() {
		setLoading(true);
		setLoadError(null);
		try {
			// Status-checked by hand: an older server 404s here with a body
			// whose error text ("Not Found") says nothing useful.
			// What the list showed last time stands while it is read again; nothing on it can be used until this answers.
			const read = await withinOpeningLimit((async (): Promise<{ error: string } | { payload: StateProfilePayload }> => {
				const res = await apiFetch("/api/settings/state-profile");
				if (res.status === 404) return { error: "This server does not offer profiles yet. Update it to switch profiles from here." };
				if (!res.ok) {
					const body = (await res.json().catch(() => null)) as { error?: string } | null;
					return { error: body?.error ?? `Request failed (${res.status})` };
				}
				return { payload: await res.json() as StateProfilePayload };
			})());
			if ("error" in read) {
				setLoadError(read.error);
				return;
			}
			setPayload(read.payload);
		} catch (e) {
			setLoadError((e as Error).message);
		} finally {
			setLoading(false);
		}
	}

	useEffect(() => { void load(); }, []);

	// Follow the restart: wait for the server to go down, then come back, then
	// walk this page into the new profile's session. The sign-in link came
	// with the switch reply (the new token was minted before the restart).
	useEffect(() => {
		if (!restarting) return;
		// The app's own background calls hit the new server with the stale
		// cookie, 401, and would race redirectToSignInOn401's assign("/") past
		// this page's own navigation. Holding its throttle guard (api.ts) for
		// the whole wait keeps this effect the only navigator.
		const holdRedirectGuard = () => {
			try {
				sessionStorage.setItem("exxperts-auth-redirect", String(Date.now()));
			} catch {
				// Without sessionStorage the guard cannot be held; the sign-in
				// still succeeds when this page's navigation wins the race.
			}
		};
		holdRedirectGuard();
		// Two independent "the new server is up" signals: an observed
		// down-then-up transition, or this page's cookie suddenly answering
		// 401 (the token rotated with the profile). The second catches a
		// restart so fast the 1s poll never saw the gap.
		let wentDown = false;
		const timer = window.setInterval(() => {
			holdRedirectGuard();
			void (async () => {
				try {
					const res = await fetch("/api/settings/state-profile", { signal: AbortSignal.timeout(1500) });
					if (res.status === 401 || (wentDown && res.ok)) {
						window.clearInterval(timer);
						location.assign(restarting.signInPath ?? "/");
					} else if (!res.ok) {
						// A dev proxy (Vite) answers 5xx for a dead backend
						// instead of failing the fetch.
						wentDown = true;
					}
				} catch {
					wentDown = true;
				}
			})();
		}, 500);
		return () => window.clearInterval(timer);
	}, [restarting]);

	async function create(): Promise<boolean> {
		setCreating(true);
		setCreateError(null);
		try {
			setPayload(await fetchJson<StateProfilePayload>("/api/settings/state-profile/create", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ name: draft.trim() }),
			}));
			setDraft("");
			return true;
		} catch (e) {
			setCreateError((e as Error).message);
			return false;
		} finally {
			setCreating(false);
		}
	}

	// The home move asks twice like everything else here, but with the
	// consequence text coming from the server's plan: what moves where, or,
	// when the chosen folder already holds exxperts data (the other-computer
	// case for a synced folder), that it is used as-is, nothing merged.
	async function pickMoveTarget() {
		setMoveBusy(true);
		setMoveError(null);
		let dir: string | null = null;
		try {
			const picked = await chooseSystemFolder("data-folder");
			if (picked.cancelled) {
				setMoveBusy(false);
				return;
			}
			if (picked.supported && picked.path) dir = picked.path;
		} catch {
			// No native picker here (remote page, headless server): type the path.
		}
		if (!dir) {
			setManualVisible(true);
			setMoveBusy(false);
			return;
		}
		await requestMovePlan(dir);
	}

	async function requestMovePlan(dir: string) {
		setMoveBusy(true);
		setMoveError(null);
		setMovePlan(null);
		try {
			setMovePlan(await fetchJson<MovePlan>("/api/settings/state-home/plan", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ dir }),
			}));
			setManualVisible(false);
		} catch (e) {
			setMoveError((e as Error).message);
		} finally {
			setMoveBusy(false);
		}
	}

	async function applyMove() {
		if (!movePlan) return;
		setMoveBusy(true);
		setMoveError(null);
		try {
			const reply = await fetchJson<{ signInPath?: string }>("/api/settings/state-home/apply", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ dir: movePlan.dir }),
			});
			setRestarting({ kind: "home", dir: movePlan.dir, signInPath: reply.signInPath ?? null });
		} catch (e) {
			// Same rule as the switch: the fetch dying means the server is going
			// down as asked; only a refusal the server sent renders as an error.
			if (e instanceof TypeError) setRestarting({ kind: "home", dir: movePlan.dir, signInPath: null });
			else setMoveError((e as Error).message);
		} finally {
			setMoveBusy(false);
		}
	}

	function arm(kind: "switch" | "delete", name: string | null): boolean {
		if (armed?.kind === kind && armed.name === name) return true;
		setArmed({ kind, name });
		setListError(null);
		return false;
	}

	async function switchTo(name: string | null, sure = false) {
		if (!sure && !arm("switch", name)) return;
		setBusy(true);
		setListError(null);
		try {
			const reply = await fetchJson<{ signInPath?: string }>("/api/settings/state-profile/switch", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ name }),
			});
			setRestarting({ kind: "switch", name, signInPath: reply.signInPath ?? null });
		} catch (e) {
			// fetch itself failing means the server dropped the connection while
			// going down, so the restart is happening. Anything else is the server
			// refusing, with its reason in the message.
			if (e instanceof TypeError) setRestarting({ kind: "switch", name, signInPath: null });
			else {
				setListError((e as Error).message);
				setArmed(null);
			}
		} finally {
			setBusy(false);
		}
	}

	async function deleteProfile(name: string, sure = false) {
		if (!sure && !arm("delete", name)) return;
		setBusy(true);
		setListError(null);
		try {
			setPayload(await fetchJson<StateProfilePayload>("/api/settings/state-profile/delete", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ name }),
			}));
		} catch (e) {
			setListError((e as Error).message);
		} finally {
			setArmed(null);
			setBusy(false);
		}
	}

	if (restarting) {
		return (
			<section className="ai-setup-section state-profiles" aria-label="Profiles">
				{lookNext && <PaneHeader title="Profiles" />}
				<p className="ai-setup-copy" role="status">
					{restarting.kind === "home"
						? `Moving the exxperts data to “${restarting.dir}”… This page reloads and signs in by itself in a few seconds.`
						: `Switching to ${lookNext ? restarting.name ?? "Standard profile" : `profile “${restarting.name ?? ".exxperts"}”`}… This page reloads and signs in by itself in a few seconds.`}
				</p>
				{restarting.signInPath && (
					<p className="ai-setup-copy">
						If nothing happens within a minute, <a href={restarting.signInPath}>sign in again manually</a>.
					</p>
				)}
			</section>
		);
	}

	if (loading && !payload) {
		return (
			<section className="ai-setup-section state-profiles" aria-label="Profiles">
				{lookNext && <PaneHeader title="Profiles" />}
				<p className="ai-setup-copy loads-late" role="status">Loading…</p>
			</section>
		);
	}

	if (loadError || !payload) {
		const failed = loadError ?? "Could not read the profiles.";
		// The new look's message carries its one button at its end, as the small kind.
		if (lookNext) {
			return (
				<section className="ai-setup-section state-profiles" aria-label="Profiles">
					<PaneHeader title="Profiles" />
					<div className="workspaces-error archived-rooms-note" role="alert">
						{failed}
						<button className="rs-btn rs-btn-sm" type="button" onClick={() => void load()}>Try again</button>
					</div>
				</section>
			);
		}
		return (
			<section className="ai-setup-section state-profiles" aria-label="Profiles">
				<div className="workspaces-error archived-rooms-note" role="alert">{failed}</div>
				<p><button className="rs-btn" type="button" onClick={() => void load()}>Try again</button></p>
			</section>
		);
	}

	// The list kept from last time, while it is read again: shown, and nothing on it can be used.
	const waitingFor = (page: ReactNode) => loading ? <div className="kept-reading-wrap" {...waitingWhile(true)}>{page}</div> : page;

	// The new look says it under the field, the old one under the row's words.
	const createErrorLine = createError && <span className="settings-row-sub workspaces-error" role="alert">{createError}</span>;

	if (lookNext) {
		return waitingFor(
			<ProfilesList
				active={payload.active}
				profiles={payload.profiles}
				home={payload.home}
				busy={busy}
				problem={listError}
				onSwitch={(name) => void switchTo(name, true)}
				onDelete={(name) => void deleteProfile(name, true)}
				draft={draft}
				onDraft={(name) => { setDraft(name); setCreateError(null); }}
				creating={creating}
				createProblem={createError}
				onCreate={create}
				move={{ plan: movePlan, busy: moveBusy, problem: moveError, typing: manualVisible, typed: manualDir, onTyped: setManualDir, onCheck: () => void requestMovePlan(manualDir.trim()), onPick: () => void pickMoveTarget(), onApply: () => void applyMove(), onDrop: () => { setMovePlan(null); setMoveError(null); } }}
			/>,
		);
	}

	return waitingFor(
		<>
			<section className="ai-setup-section state-profiles" aria-label="Profiles on this computer">
				<div className="settings-rows">
					<div className="settings-row">
						<div className="settings-row-main">
							{/* The standard profile is a role, not a folder name: it says what it is
							    and answers on the spot why no Delete button stands next to it. A named
							    profile keeps its own name. Its folder is in the Data folder row. */}
							<span className="settings-row-label">{payload.active ?? "Standard profile"}</span>
							<span className="settings-row-sub">
								{payload.active === null
									? "Always on this computer; it cannot be deleted."
									: "Everything you see in the app right now lives here"}
							</span>
						</div>
						<span className="settings-row-value">Loaded</span>
					</div>
					{payload.active !== null && (
						<div className="settings-row">
							<div className="settings-row-main">
								<span className="settings-row-label">Standard profile</span>
								<span className="settings-row-sub">Always on this computer; it cannot be deleted</span>
								{armed?.kind === "switch" && armed.name === null && (
									<span className="settings-row-sub state-profile-asking" role="status">Switch back to “.exxperts” and reload now?</span>
								)}
							</div>
							<div className="settings-row-value">
								{armed?.kind === "switch" && armed.name === null && (
									<button className="rs-btn" type="button" disabled={busy} onClick={() => setArmed(null)}>Keep it</button>
								)}
								<button className={armed?.kind === "switch" && armed.name === null ? "rs-btn rs-btn-primary" : "rs-btn"} type="button" disabled={busy} onClick={() => void switchTo(null)}>
									{busy && armed?.kind === "switch" && armed.name === null ? "Switching…" : armed?.kind === "switch" && armed.name === null ? "Switch and reload" : "Switch"}
								</button>
							</div>
						</div>
					)}
					{payload.profiles.map((profile) => {
						const switchArmed = armed?.kind === "switch" && armed.name === profile.name;
						const deleteArmed = armed?.kind === "delete" && armed.name === profile.name;
						return (
							<div className={deleteArmed ? "settings-row settings-row-armed" : "settings-row"} key={profile.name}>
								<div className="settings-row-main">
									<span className="settings-row-label">{profile.name}</span>
									{switchArmed && (
										<span className="settings-row-sub state-profile-asking" role="status">Switch to “{profile.name}” and reload now?</span>
									)}
									{deleteArmed && (
										<span className="settings-row-sub room-danger-armed" role="alert">
											Delete “{profile.name}” forever? Everything in it is removed from this machine.
										</span>
									)}
								</div>
								<div className="settings-row-value">
									{(switchArmed || deleteArmed) && (
										<button className="rs-btn" type="button" disabled={busy} onClick={() => setArmed(null)}>Keep it</button>
									)}
									{!deleteArmed && (
										<button className={switchArmed ? "rs-btn rs-btn-primary" : "rs-btn"} type="button" disabled={busy} onClick={() => void switchTo(profile.name)}>
											{busy && switchArmed ? "Switching…" : switchArmed ? "Switch and reload" : "Switch"}
										</button>
									)}
									{!switchArmed && (
										<button className="rs-btn rs-btn-danger" type="button" disabled={busy} onClick={() => void deleteProfile(profile.name)}>
											{busy && deleteArmed ? "Deleting…" : "Delete"}
										</button>
									)}
								</div>
							</div>
						);
					})}
					<div className="settings-row state-profile-new">
						<div className="settings-row-main">
							<span className="settings-row-label">New profile</span>
							<span className="settings-row-sub">Adds an empty profile, like a fresh install, to the list above. The loaded profile stays loaded until you switch.</span>
							{!lookNext && createErrorLine}
						</div>
						<div className="settings-row-value">
							<input
								className="launcher-path-input"
								type="text"
								value={draft}
								placeholder="Profile name"
								aria-invalid={lookNext && createError ? true : undefined}
								disabled={creating}
								onChange={(e) => { setDraft(e.target.value); setCreateError(null); }}
								onKeyDown={(e) => { if (e.key === "Enter") void create(); }}
								aria-label="New profile name"
							/>
							{/* Never greyed for an empty name: pressing it shows the server's own reason. */}
							<button className="rs-btn" type="button" disabled={creating} onClick={() => void create()}>
								{creating ? "Creating…" : "Create profile"}
							</button>
							{lookNext && createErrorLine}
						</div>
					</div>
				</div>
				{listError && <div className="workspaces-error archived-rooms-note" role="alert">{listError}</div>}
			</section>
			{payload.home && (
				<section className="ai-setup-section state-profiles settings-group" aria-label="Data folder">
					<p className="settings-group-kicker">Data folder</p>
					<div className="settings-rows">
						<div className="settings-row">
							<div className="settings-row-main">
								<span className="settings-row-label"><DataFolderPath dir={payload.home.dir} /></span>
								<span className="settings-row-sub">
									{payload.home.source === "default"
										? "All profiles live here. They can move anywhere, for example a folder synced by OneDrive or Dropbox, to use the same setup on more than one computer."
										: payload.home.source === "env"
											? "All profiles live here, set by the EXXPERTS_DATA_DIR environment variable."
											: "All profiles live here. Moving takes every profile along and reloads exxperts."}
								</span>
								{!payload.home.canMove && !movePlan && <span className="settings-row-sub">{payload.home.reason}</span>}
								{movePlan && (
									<span className="settings-row-sub state-profile-asking" role="status">
										{movePlan.mode === "migrate"
											? `Move everything to “${movePlan.dir}” and reload now? ${movePlan.moving.length > 0 ? `${movePlan.moving.join(", ")} move there.` : "It becomes the new data folder."} Nothing is deleted, nothing changes inside your profiles.`
											: `“${movePlan.dir}” already holds exxperts data. Use that data as it is and reload now? What is loaded right now stays behind, unchanged, at “${payload.home.dir}”: nothing is moved or merged.`}
									</span>
								)}
							</div>
							<div className="settings-row-value">
								{movePlan ? (
									<>
										<button className="rs-btn" type="button" disabled={moveBusy} onClick={() => { setMovePlan(null); setMoveError(null); }}>Keep it</button>
										<button className="rs-btn rs-btn-primary" type="button" disabled={moveBusy} onClick={() => void applyMove()}>
											{moveBusy ? "Moving…" : movePlan.mode === "migrate" ? "Move and reload" : "Use it and reload"}
										</button>
									</>
								) : payload.home.canMove ? (
									<button className="rs-btn" type="button" disabled={moveBusy} onClick={() => void pickMoveTarget()}>
										{moveBusy ? "Choosing…" : "Move"}
									</button>
								) : null}
							</div>
						</div>
						{manualVisible && !movePlan && (
							<div className="settings-row">
								<div className="settings-row-main">
									<span className="settings-row-sub">No folder picker is available here. Enter the full path of the new folder.</span>
								</div>
								<div className="settings-row-value">
									<input
										className="launcher-path-input"
										type="text"
										value={manualDir}
										placeholder="/path/to/folder"
										disabled={moveBusy}
										onChange={(e) => setManualDir(e.target.value)}
										onKeyDown={(e) => { if (e.key === "Enter" && manualDir.trim()) void requestMovePlan(manualDir.trim()); }}
										aria-label="New data folder path"
									/>
									<button className="rs-btn" type="button" disabled={moveBusy || !manualDir.trim()} onClick={() => void requestMovePlan(manualDir.trim())}>
										Check
									</button>
								</div>
							</div>
						)}
					</div>
					{moveError && <div className="workspaces-error archived-rooms-note" role="alert">{moveError}</div>}
				</section>
			)}
		</>,
	);
}
