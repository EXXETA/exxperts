/**
 * The web server's entry. It embeds the exxperts runtime SDK and serves one
 * agent session per WebSocket connection (room-socket.ts, which also
 * describes the wire protocol).
 *
 * The order of the imports below is the order the server's routes and hooks
 * register, since each route module registers while it loads: a module must
 * not import one that comes after it, and a new route module goes in at the
 * place where its routes belong. After the imports come the boot migrations
 * and sweeps, then listen and the graceful stop.
 */

import "dotenv/config";
import "./windows-renames.js";
import "./company-network-start.js";
import "./server-load-order.js";
import { REPO_ROOT } from "./server-install-root.js";
import { app, PORT } from "./server-app.js";
import { noteRunningHere } from "./running-here.js";
import "./stray-failures.js";
import "./full-disk-answers.js";
import { remoteMode } from "./request-checks.js";
import "./remote-routes.js";
import "./memory-by-hand.js";
import "./room-routes.js";
import "./saved-prompts-routes.js";
import "./room-schedule-routes.js";
import "./computer-fonts-routes.js";
import "./keep-awake-routes.js";
import "./room-runtime-routes.js";
import "./room-thread-routes.js";
import "./room-beside-routes.js";
import "./side-chat-routes.js";
import "./room-settings-routes.js";
import "./memory-import-routes.js";
import "./memory-learn-status.js";
import "./notes-by-routes.js";
import "./search-asks-routes.js";
import "./pictures/picture-yes-routes.js";
import "./sensitive-notes-routes.js";
import "./room-browser/browser-routes.js";
import "./room-jobs/job-routes.js";
import { startPhoneNotices } from "./phone/phone-notices.js";
import "./phone/phone-routes.js";
import { startRoomJobs } from "./room-jobs/jobs.js";
import { startPageWatches } from "./room-browser/page-watches.js";
import { closeRoomBrowsers } from "./room-browser/room-browser.js";
import "./room-fold-routes.js";
import "./room-remember-routes.js";
import { cancelProviderLogin } from "./provider-auth.js";
import "./provider-auth-routes.js";
import "./model-routes.js";
import { saveGatewayEverywhere } from "./gateways.js";
import "./room-colours-setting.js";
import "./language-setting.js";
import "./new-rooms-routes.js";
import "./settings-routes.js";
import "./voice-routes.js";
import "./account-name.js";
import "./state-home-routes.js";
import "./gateway-routes.js";
import "./skill-routes.js";
import "./skill-edit-routes.js";
import "./mcp-routes.js";
import "./connector-file-routes.js";
import "./plugins/plugin-routes.js";
import "./everyday-apps/everyday-routes.js";
import "./everyday-apps/mail-wait-routes.js";
import { startMailWaits } from "./everyday-apps/mail-waits.js";
import "./folder-waits/folder-wait-routes.js";
import { startFolderWaits } from "./folder-waits/folder-waits.js";
import { startClearingPastDays } from "./past-days.js";
import "./memory-routes.js";
import "./spending-limit-routes.js";
import "./plan-use-routes.js";
import "./copy-routes.js";
import "./scheduled-report-offers-routes.js";
import "./call-title.js";
import "./call-ended.js";
import "./call-notes/routes.js";
import "./room-look-routes.js";
import "./room-socket.js";
import "./artifact-routes.js";
import "./room-files-routes.js";
import "./room-computer-routes.js";
import "./static-files.js";
import "./compressed-answers.js";
import { existsSync } from "node:fs";
import path from "node:path";
import { AuthStorage, getAgentDir } from "@exxeta/exxperts-runtime";
import { migrateBuiltInAiProfiles } from "./built-in-ai-profile-migration.js";
import { allRoomsFollowAtStart } from "./all-rooms-notes.js";
import { PERSISTENT_AGENTS_ROOT, sweepPersistentAgentPurgeTombstones, listPersistentAgents, countPersistentAgentTurnsInFlight } from "./persistent-agents.js";
import { persistentRoomCommandsOnInOlderApp } from "./persistent-room-workspace-policy.js";
import { worksThereAfterStop } from "./room-works-there.js";
import { dropDeletedFolders, endNewNames, putLeftFoldersAway } from "./room-own-folder.js";
import { endTemporaryRoomsLeft } from "./temporary-chats.js";
import { loadPersistentRoomProtection } from "./persistent-room-protection.js";
import { actedWindowsBoxState, noteWindowsBoxState, roomBoxSettled, windowsBoxChecks, windowsCheckBegins } from "./room-box/box-available.js";
import { windowsStartAnswer } from "./room-box/windows/start-check.js";
import { listPersistentAgentIds } from "./persistent-agent-status.js";
import { putBackLostState } from "./room-lost-state.js";
import { runStartupResumes } from "./memory-resume.js";
import { runMemoryUpdatePass } from "./memory-update-pass.js";
import { startQuietLearning } from "./memory-learn.js";
import { putNotesRightEverywhere } from "./notes-put-right.js";
import { claimPersistentRoomBashAutoApproveDefaults } from "./persistent-room-bash-settings.js";
import { migrateRoomModels } from "./room-models-migration.js";
import { healShelfMaintenanceAtBoot } from "./persistent-room-shelf.js";
import { migrateTaskArtifactsToShelves } from "./persistent-room-shelf-migration.js";
import { sweepOrphanedTaskLedgerRecords } from "./persistent-room-task-ledger.js";
import { writeOpenAiCompatibleGateway, readOpenAiCompatibleGateways, findOpenAiCompatibleGateway } from "./openai-compatible-gateways.js";
import { readGatewayProviderBaseUrl } from "./openai-compatible-gateway-catalog.js";
import { normalizeGatewayBaseUrl, discoverGatewayModels } from "./openai-compatible-gateway-detect.js";
import { type GatewayDeclarationsRefreshLoopHandle, resolveGatewayDeclarationsRefreshOptionsFromEnv, startGatewayDeclarationsRefreshLoop } from "./openai-compatible-gateway-refresh.js";
import { startServiceModelLooks } from "./service-models.js";
import { startSkillAutoUpdates } from "./skill-updates.js";
import { readWebSearchSettings } from "./web-search-settings.js";
import { startPersistentRoomSchedulePreflightLoop, resolvePersistentRoomSchedulePreflightLoopOptionsFromEnv } from "./persistent-room-schedule-preflight-loop.js";
import { lookForDueTasksNow } from "./schedule-soon.js";
import { startNoticingSleep } from "./asleep.js";
import { startKeepAwake } from "./keep-awake.js";
import { roomsAtWork } from "./rooms-at-work.js";
import { startTellingDesktop } from "./tell-desktop.js";
import { startScheduledPromptBackgroundExecutionLoop, resolveScheduledPromptBackgroundExecutionLoopOptionsFromEnv } from "./scheduled-prompt-background-execution-loop.js";
import { artifactRoot } from "../../../pi-package/extensions/artifacts/index.js";
import { ensureRoomScopedMcpGrantsMigration } from "../../../pi-package/extensions/mcp/room-scope.js";
import { ensureProductAppUserDirs } from "../../../pi-package/product-state-paths.js";
import { legacyUserSkillsLeft, migrateLegacyUserSkills } from "./skills-store.js";
import { importHistoricalSessionUsage } from "./usage-import.js";
import { usageSums } from "./usage-sums.js";
import { updateSearxngOnBoot } from "./searxng-setup.js";
import { isSharedServer, serverHooks } from "./server-hooks.js";
import { installServerStop } from "./server-stop.js";
import { adoptStoredValues } from "./stored-values.js";
import { lockSavedSignIns } from "./saved-sign-ins/start.js";
import { locksSavedSignIns, savedSignInsOpened } from "./saved-sign-ins/start-early.js";

// A gateway key the server's start provides reaches every key reader from memory, before any boot step reads one.
const startGateway = serverHooks().startGateway?.();
if (startGateway) AuthStorage.setProcessKey(startGateway.providerId, startGateway.key);
// Stored keys and connector values open and seal with the start's key, before any boot step reads one.
const storedValues = serverHooks().storedValues?.();
if (storedValues) adoptStoredValues(storedValues, AuthStorage.setStoredTextCodec);
await savedSignInsOpened;

ensureProductAppUserDirs();

// Unify the skills store (spec §1): move any skills left in the pre-unification
// web dir (~/.exxperts/app/skills) into the canonical loader dir. No overwrite on
// a name collision (canonical wins, the legacy copy is left in place + warned).
// A shared server's canonical dir is the organisation's library, which only its
// admin adds to: the skills stay where they are, noted by the legacySkillsLeft slot.
try {
	if (isSharedServer()) {
		const left = legacyUserSkillsLeft();
		if (left.count > 0) {
			app.log.warn("skills in the old skills folder were left there, outside the library");
			serverHooks().legacySkillsLeft?.(left);
		}
	} else {
		const migrated = migrateLegacyUserSkills((message) => app.log.warn(message));
		if (migrated.moved.length > 0) {
			app.log.info(`skills migration: moved ${migrated.moved.length} skill(s) into the canonical store: ${migrated.moved.join(", ")}`);
		}
	}
} catch (e) {
	app.log.warn({ err: (e as Error).message }, "skills migration failed");
}

// Reconcile the ledger with the pi-session files (CLI-attach turns land there
// from a separate process; disconnect races can also drop rows). Exact-match
// dedupe makes this idempotent, so it runs every boot, before the server
// accepts traffic.
try {
	const imported = importHistoricalSessionUsage(PERSISTENT_AGENTS_ROOT, (message) => app.log.warn(message));
	if (imported && imported.rows > 0) {
		app.log.info(`usage reconcile: recovered ${imported.rows} unrecorded turns (est. ${imported.cost.toFixed(2)}) from session files`);
	}
} catch (e) {
	app.log.warn({ err: (e as Error).message }, "usage reconcile failed");
}
// Read on from where the last start stopped, so the Usage page opens on sums that are ready; the page asks again if this fails.
if (!isSharedServer()) void usageSums().catch(() => {});

// Task-ledger boot sweep (assets contract §2): a row can only still be
// `running` at boot if the process died before finalizing it.
try {
	const sweptTasks = sweepOrphanedTaskLedgerRecords();
	if (sweptTasks > 0) app.log.info(`task ledger: marked ${sweptTasks} interrupted task(s) orphaned`);
} catch (e) {
	app.log.warn({ err: (e as Error).message }, "task ledger boot sweep failed");
}

// Purge-tombstone sweep: a room purge detaches the room dir by rename and
// removes it last, so a crash or a refusing OS can leave a <id>.purging-<ts>
// tombstone. What that purge had left to delete is deleted here, before the
// loops below look for a scheduled task.
try {
	const sweptTombstones = sweepPersistentAgentPurgeTombstones();
	if (sweptTombstones > 0) app.log.info(`purge tombstones: finished ${sweptTombstones} cut room deletion(s)`);
} catch (e) {
	app.log.warn({ err: (e as Error).message }, "purge tombstone boot sweep failed");
}
// A room's own folder that such a stop left between two names, before another room can take the one it had.
try {
	endNewNames();
	worksThereAfterStop();
} catch (e) {
	app.log.warn({ err: (e as Error).message }, "rooms' folders: a new name that was cut short waits");
}
// The files of a deleted room's own folder that such a stop left, or that another program had open.
void putLeftFoldersAway().then(dropDeletedFolders).catch((e) => app.log.warn({ err: (e as Error).message }, "deleted rooms' folders boot sweep failed"));

// Temporary chats end with the app (lastly, below): what one that was cut short left goes here, before anything reads it, and one forgotten a day after its last message.
if (!isSharedServer()) {
	try {
		// Started again by the desktop app after a crash, nobody has closed anything: what the person had open stays.
		const ended = await endTemporaryRoomsLeft(process.env.EXXPERTS_SAME_SITTING === "1" ? "unused" : "all");
		if (ended > 0) app.log.info(`temporary chats: deleted ${ended} left by the last run`);
	} catch (e) {
		app.log.warn({ err: (e as Error).message }, "temporary chats boot sweep failed");
	}
	setInterval(() => void endTemporaryRoomsLeft("unused").catch(() => undefined), 60 * 60_000).unref();
}

// Each room's protection is read once, here: from now on only the app's own
// control changes it. A room whose file can't be read is protected. A shared
// server boxes no room, so its rooms' files never count.
try {
	if (!isSharedServer()) loadPersistentRoomProtection(listPersistentAgentIds());
} catch (error) {
	app.log.warn({ err: error }, "room protection was not read; every room is protected until the next start");
}

// A person's own Windows PC checks once whether its box can run; binds and new
// rooms wait for the answer (roomBoxSettled), up to its 20 s. Never on a Mac or
// a shared server.
if (windowsBoxChecks()) {
	windowsCheckBegins();
	void windowsStartAnswer().then((answer) => {
		noteWindowsBoxState(answer.state);
		// Acting as Windows, the state is the acted one and the reason says there is no box.
		const state = actedWindowsBoxState() ?? answer.state;
		app.log[state === "on" ? "info" : "warn"]({ state, ...(answer.state === "on" ? {} : { reason: answer.reason }) }, "the Windows box's check at start");
	});
}

// A room whose state file was damaged gets its open chat back, before anything reads the room or writes that file anew.
for (const id of listPersistentAgentIds()) {
	try {
		if (putBackLostState(id)) app.log.warn({ room: id }, "the room's state was damaged or gone; its open chat is open again");
	} catch (e) {
		app.log.warn({ room: id, err: (e as Error).message }, "the room's state can't be read and could not be put back");
	}
}

// Boot settle: a save a crash left half done is finished, or dropped when it
// never reached its commit point, in every room before anything reads it
// (memory-commit.ts). Reading a room's status settles it.
try {
	listPersistentAgents("every room");
} catch (e) {
	app.log.warn({ err: (e as Error).message }, "boot settle of pending saves failed");
}
// After it: a note taken back just before a stop leaves the text all rooms read too.
allRoomsFollowAtStart();

// Boot heal FIRST: replay any rename journal a crash left mid-rewrite and
// finish any staged delete whose undo window outlived its process. It must run
// BEFORE the migration mutates the shelf namespace: the rename-journal replay
// keys on "oldName gone = the move happened", and the migration allocates
// shelf names by what exists on disk — run after it, a crash-freed oldName
// could already hold an unrelated migrated output, the replay would read the
// name as reclaimed and skip the rewrite, and the renamed file's ledger rows
// would resolve to the wrong bytes forever. Heal reads nothing the migration
// produces (rename journals and trash tokens are shelf-only state), so this
// order is safe — and it is the only order that keeps the replay predicate
// unambiguous.
try { healShelfMaintenanceAtBoot(); } catch (e) { app.log.warn({ err: (e as Error).message }, "shelf boot heal failed; the files listing retries per room"); }

// Shelf migration (files core slice): task-store artifacts move in with their
// room, once, before the server accepts traffic. Idempotent per room (marker)
// and per record (rename + rewrite each heal independently); the orphan sweep
// inside runs only after every room migrated cleanly and logs every removal to
// migration-removed.log next to the store. Runs AFTER the ledger boot sweep so
// interrupted `running` rows are terminal before their folders are walked, and
// AFTER the shelf boot heal (see above) so the shelf namespace it allocates
// into is fully healed.
try {
	const shelfMigration = migrateTaskArtifactsToShelves({ artifactsRoot: artifactRoot(), log: (message) => app.log.info(message) });
	if (shelfMigration.filesMoved > 0 || shelfMigration.orphanEntriesDeleted > 0 || shelfMigration.entriesMovedAside > 0) {
		app.log.info(`shelf migration: ${shelfMigration.roomsMigrated} room(s), ${shelfMigration.filesMoved} file(s) moved, ${shelfMigration.orphanEntriesDeleted} store entr${shelfMigration.orphanEntriesDeleted === 1 ? "y" : "ies"} removed, ${shelfMigration.entriesMovedAside} moved aside`);
	}
	for (const migrationError of shelfMigration.errors) app.log.warn(`shelf migration: ${migrationError}`);
} catch (e) {
	app.log.warn({ err: (e as Error).message }, "shelf migration failed; task-store artifacts stay in place until the next boot");
}

// Built-in AI profile migration (0.13.2): a custom model list saved earlier on
// the Claude or ChatGPT profile is dropped so the curated list shows, and a
// saved active-profile pointer that names a profile which no longer exists is
// cleared. Idempotent; a failure logs and never blocks the start.
try {
	migrateBuiltInAiProfiles({ log: (message) => app.log.info(message) });
} catch (e) {
	app.log.warn({ err: (e as Error).message }, "built-in AI profile migration failed; the saved files stay as they are");
}

// Model per room (0.14): each room's preferred model becomes its conversation
// pick, and the defaults for new rooms are written from the saved profile.
// Idempotent, never removes a file before its replacement reads back, and a
// failure logs and never blocks the start.
try {
	migrateRoomModels({ log: (message) => app.log.info(message) });
} catch (e) {
	app.log.warn({ err: (e as Error).message }, "room models migration failed; the saved files stay as they are");
}

// Per-room MCP update-day migration: before the server accepts traffic, every
// EXISTING room without a grants file receives the full current connector
// list (nothing a room could do before the update stops working), one time
// only (marker-guarded; a room session's registration runs the same guarded
// migration, whichever comes first wins). An unreadable config file ABORTS the
// run without the marker - the adapter would silently read it as "no
// servers" and this migration must never wipe legacy rooms off a corrupt
// file - so the next boot retries.
try {
	const migration = await ensureRoomScopedMcpGrantsMigration();
	if (migration.skipped === "unreadable-config") {
		app.log.warn("per-room MCP migration skipped: a connector config file is unreadable; existing rooms keep no grants file until a boot after the file is fixed");
	} else if (migration.migrated.length > 0) {
		app.log.info(`per-room MCP migration: granted the full connector list to ${migration.migrated.length} existing room(s)`);
	}
} catch (e) {
	app.log.warn({ err: (e as Error).message }, "per-room MCP grants migration failed; rooms without a grants file read as empty until the next boot");
}

let schedulerPreflightLoopHandle: ReturnType<typeof startPersistentRoomSchedulePreflightLoop> | null = null;

let schedulerExecutionLoopHandle: ReturnType<typeof startScheduledPromptBackgroundExecutionLoop> | null = null;

let gatewayDeclarationsRefreshHandle: GatewayDeclarationsRefreshLoopHandle | null = null;

let serviceModelLooksHandle: ReturnType<typeof startServiceModelLooks> | null = null;

let pageWatchesHandle: ReturnType<typeof startPageWatches> | null = null;

let mailWaitsHandle: ReturnType<typeof startMailWaits> | null = null;

let folderWaitsHandle: ReturnType<typeof startFolderWaits> | null = null;

let roomJobsHandle: ReturnType<typeof startRoomJobs> | null = null;

let pastDaysHandle: ReturnType<typeof startClearingPastDays> | null = null;

let noticingSleepHandle: ReturnType<typeof startNoticingSleep> | null = null;

let keepAwakeHandle: ReturnType<typeof startKeepAwake> | null = null;

let tellingDesktopHandle: ReturnType<typeof startTellingDesktop> | null = null;

let phoneNoticesHandle: ReturnType<typeof startPhoneNotices> | null = null;

let skillAutoUpdatesHandle: ReturnType<typeof startSkillAutoUpdates> | null = null;

// The loops that start work, stopped at the server's close and at the start of a server stop.
const stopBackgroundLoops = (): void => {
	// Claude's sign-in is a program of its own: waiting for its page, it would outlive the app.
	cancelProviderLogin();
	schedulerExecutionLoopHandle?.stop();
	schedulerExecutionLoopHandle = null;
	schedulerPreflightLoopHandle?.stop();
	schedulerPreflightLoopHandle = null;
	gatewayDeclarationsRefreshHandle?.stop();
	gatewayDeclarationsRefreshHandle = null;
	serviceModelLooksHandle?.stop();
	serviceModelLooksHandle = null;
	pageWatchesHandle?.stop();
	pageWatchesHandle = null;
	mailWaitsHandle?.stop();
	mailWaitsHandle = null;
	folderWaitsHandle?.stop();
	folderWaitsHandle = null;
	roomJobsHandle?.stop();
	roomJobsHandle = null;
	pastDaysHandle?.stop();
	pastDaysHandle = null;
	noticingSleepHandle?.stop();
	noticingSleepHandle = null;
	keepAwakeHandle?.stop();
	keepAwakeHandle = null;
	tellingDesktopHandle?.stop();
	tellingDesktopHandle = null;
	phoneNoticesHandle?.stop();
	phoneNoticesHandle = null;
	skillAutoUpdatesHandle?.stop();
	skillAutoUpdatesHandle = null;
};

app.addHook("onClose", async () => {
	stopBackgroundLoops();
	// With their sign-ins kept, and no Chromium left running behind the app.
	await closeRoomBrowsers();
});

// Rooms that had bash before the approval card ran commands without asking;
// the one-time grant preserves that. Only a room an older app saved can be one:
// one this version wrote, as in a data folder brought from elsewhere, asks
// until its person chooses Auto. A failed sweep only means rooms ask.
// It is given in each room's protection, so on Windows it waits for the check;
// its rooms are picked now, before a request can turn a room's commands on.
const bashApprovalSweepFailed = (error: unknown) => app.log.warn({ err: error }, "bash auto-approve upgrade sweep failed; affected rooms will ask per command");
let bashApprovalGrant: ReturnType<typeof claimPersistentRoomBashAutoApproveDefaults> = null;
try {
	bashApprovalGrant = claimPersistentRoomBashAutoApproveDefaults(
		listPersistentAgents("every room").map((agent) => ({ id: agent.id, bashEnabled: persistentRoomCommandsOnInOlderApp(agent.id) })),
	);
} catch (error) {
	bashApprovalSweepFailed(error);
}
void roomBoxSettled().then(() => {
	if (!bashApprovalGrant) return;
	try {
		const bashApprovalMigration = bashApprovalGrant();
		if (bashApprovalMigration.migrated.length > 0) {
			app.log.info({ rooms: bashApprovalMigration.migrated }, "bash auto-approve preserved for rooms predating the approval card");
		}
	} catch (error) {
		bashApprovalSweepFailed(error);
	}
});

// Tokens of the Claude sign-in this app made before are no longer used, so they don't stay on the disk either. Looked for only where there is a file: opening the store would make one.
try {
	if (existsSync(path.join(getAgentDir(), "auth.json")) && AuthStorage.create().forgetRetiredSignIn()) app.log.info("an earlier Claude sign-in was removed; a Claude plan now connects through Claude Code");
} catch (error) {
	app.log.warn({ kind: (error as NodeJS.ErrnoException).code ?? "not-readable" }, "an earlier Claude sign-in could not be removed from auth.json; it is not used");
}

const schedulerPreflightLoopOptions = resolvePersistentRoomSchedulePreflightLoopOptionsFromEnv(process.env, app.log);

const schedulerExecutionLoopOptions = resolveScheduledPromptBackgroundExecutionLoopOptionsFromEnv(process.env, app.log);

const gatewayDeclarationsRefreshOptions = resolveGatewayDeclarationsRefreshOptionsFromEnv(process.env, app.log);

app.listen({ port: PORT, host: "127.0.0.1" })
	.then(async () => {
		console.log(`exxperts web server on http://localhost:${PORT} (ws: /ws, ui: /, local-only)`);
		noteRunningHere();
		// After the loopback listener is up, honor a persisted remote-enable.
		// applyBootState never throws and never touches the primary listener:
		// a bad state file or a missing tailnet address degrades to remote-off
		// with a logged reason. Fire-and-forget on purpose: a boot-time TLS
		// certificate renewal (expired while the app was off) may block for a
		// while, and nothing below depends on remote state, so the scheduler
		// loops must not wait for it. The catch keeps a contract violation
		// from becoming an unhandled rejection.
		void remoteMode.applyBootState().catch((error) => app.log.warn({ err: error }, "remote mode boot apply failed; remote stays off"));
		// Each desktop room becomes one continuous chat with Memory on, once (memory-update-pass.ts); then a learn a restart cut goes on.
		void runMemoryUpdatePass()
			.catch((error) => app.log.warn({ err: error }, "the rooms' update did not finish"))
			.then(() => runStartupResumes())
			.then(() => putNotesRightEverywhere())
			.catch((error) => app.log.warn({ err: error }, "cut memory runs did not continue"));
		// A room left quiet for a few hours learns what is left (memory-learn.ts); off where Memory is off.
		startQuietLearning();
		// The local search engine catches up with the pinned image and settings.
		void (async () => {
			const saved = readWebSearchSettings().saved;
			await updateSearxngOnBoot(REPO_ROOT, saved.provider === "searxng" ? saved.baseUrl ?? null : null);
		})().catch((error) => app.log.warn({ err: error }, "local search engine update skipped"));
		// First, so that what looks for due work knows how long nothing could run.
		noticingSleepHandle = startNoticingSleep();
		keepAwakeHandle = startKeepAwake(roomsAtWork);
		tellingDesktopHandle = startTellingDesktop();
		if (schedulerPreflightLoopOptions.enabled !== false) {
			schedulerPreflightLoopHandle = startPersistentRoomSchedulePreflightLoop({
				...schedulerPreflightLoopOptions,
				logger: app.log,
			});
		}
		if (!isSharedServer()) pageWatchesHandle = startPageWatches();
		if (!isSharedServer()) mailWaitsHandle = startMailWaits();
		if (!isSharedServer()) folderWaitsHandle = startFolderWaits();
		// Long jobs a close or a cut left unfinished go on (room-jobs/jobs.ts).
		roomJobsHandle = startRoomJobs();
		pastDaysHandle = startClearingPastDays();
		phoneNoticesHandle = startPhoneNotices();
		if (schedulerExecutionLoopOptions.enabled !== false) {
			schedulerExecutionLoopHandle = startScheduledPromptBackgroundExecutionLoop({
				...schedulerExecutionLoopOptions,
				logger: app.log,
			});
		}
		// A task whose time passed while exxperts was closed begins as the app opens, not a minute into it.
		setTimeout(lookForDueTasksNow, 3_000).unref();
		// Saved gateways re-read what they declare (prices, flags, windows) a
		// few seconds from now and once a day after that, through the panel's
		// own resolve, probe and save seams, so the snapshots stop going stale
		// between visits to the panel. Best effort throughout: the loop never
		// throws, and a gateway that cannot be reached keeps what it has.
		gatewayDeclarationsRefreshHandle = startGatewayDeclarationsRefreshLoop({
			readGateways: () => readOpenAiCompatibleGateways().gateways,
			findGateway: (gatewayId) => findOpenAiCompatibleGateway(gatewayId),
			resolveBaseUrl: (gateway) => normalizeGatewayBaseUrl(gateway.baseUrl || readGatewayProviderBaseUrl(gateway.providerId)),
			readKey: async (providerId) => (await AuthStorage.create().getApiKey(providerId)) ?? undefined,
			discover: discoverGatewayModels,
			// The panel's save minus the key: catalog entry first, store second,
			// same order and same failure story as a person pressing Save.
			save: (gateway) => saveGatewayEverywhere(gateway, "", false),
			// A shared server's admin decides which models may cost money: none joins by itself there.
			rememberOffered: isSharedServer() ? undefined : (gateway) => void writeOpenAiCompatibleGateway(gateway),
			logger: app.log,
		}, gatewayDeclarationsRefreshOptions);
		// Which AIs a saved key can use now, asked of its service (service-models.ts).
		if (gatewayDeclarationsRefreshOptions.enabled !== false) serviceModelLooksHandle = startServiceModelLooks();
		// Skills' repositories are asked for new versions a few minutes from now and
		// once a day, and only a skill whose Update automatically is on takes one by
		// itself (never on a shared server).
		skillAutoUpdatesHandle = startSkillAutoUpdates({ logger: { info: (line) => app.log.info(line), warn: (line) => app.log.warn(line) } });
		// The graceful stop on SIGTERM and SIGINT (server-stop.ts). The scheduler's
		// loops are kept here, so a tick still running is seen after their handles clear.
		const schedulerLoopsForStop = [schedulerPreflightLoopHandle, schedulerExecutionLoopHandle].filter((loop) => loop !== null);
		installServerStop({
			app,
			sharedServer: isSharedServer(),
			waitSeconds: serverHooks().stopWaitSeconds,
			turnsRunning: countPersistentAgentTurnsInFlight,
			schedulerTickRunning: () => schedulerLoopsForStop.some((loop) => loop.isRunning()),
			stopLoops: stopBackgroundLoops,
			lastly: isSharedServer() ? undefined : () => endTemporaryRoomsLeft("all"),
		});
		// What still lies readable on the disk from before is locked now, beside the first page.
		if (locksSavedSignIns) void lockSavedSignIns((message) => app.log.warn(message));
	})
	.catch((err: NodeJS.ErrnoException) => {
		if (err?.code === "EADDRINUSE") {
			console.error(`Port ${PORT} is already in use. Is exxperts already running?`);
			console.error(`Stop the other process, or pick another port: exxperts --port <port>`);
		} else {
			console.error(`Could not start the exxperts web server: ${err?.message ?? err}`);
		}
		process.exit(1);
	});
