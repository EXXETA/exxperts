import { useKeptState, waitingWhile, withinOpeningLimit } from "./kept-state";
import { useEffect, useState, type ReactNode } from "react";
import { apiFetch, fetchJson, SERVER_STUMBLED, serverSentence } from "../api";
import { chooseSystemFolder } from "../persistent-room-workspace-api";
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
type MovePlan = { dir: string; mode: "migrate" | "adopt"; moving: string[]; /** Whether a room has a Linux computer, which a move leaves behind. */ linux?: boolean };

/** One armed action at a time; name null addresses the standard profile. */
type Armed = { kind: "switch" | "delete"; name: string | null } | null;

/** Terminal restart states: a profile switch, or a move of the whole data home. */
type Restarting = { kind: "switch"; name: string | null; signInPath: string | null } | { kind: "home"; dir: string; signInPath: string | null };

/** The Profiles page. */
export function StateProfileSection() {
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
					return { error: serverSentence(body) ?? SERVER_STUMBLED };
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
				body: JSON.stringify({ dir: movePlan.dir, mode: movePlan.mode }),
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
				<PaneHeader title="Profiles" />
				<p className="ai-setup-copy" role="status">
					{restarting.kind === "home"
						? `Moving the exxperts data to “${restarting.dir}”… This page reloads and signs in by itself in a few seconds.`
						: `Switching to ${restarting.name ?? "Standard profile"}… This page reloads and signs in by itself in a few seconds.`}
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
				<PaneHeader title="Profiles" />
				<p className="ai-setup-copy loads-late" role="status">Loading…</p>
			</section>
		);
	}

	if (loadError || !payload) {
		const failed = loadError ?? "Could not read the profiles.";
		// The message carries its one button at its end, as the small kind.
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

	// The list kept from last time, while it is read again: shown, and nothing on it can be used.
	const waitingFor = (page: ReactNode) => loading ? <div className="kept-reading-wrap" {...waitingWhile(true)}>{page}</div> : page;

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
		/>
	);
}
