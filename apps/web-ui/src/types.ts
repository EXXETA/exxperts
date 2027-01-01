import type { JobPlanView } from "../../web-server/src/room-jobs/job-plan-words";
import type { RoomLook } from "../../web-server/src/room-look-choice";
import type { RunAiFailure } from "../../web-server/src/run-after-limit";
import type { StoppedQuestion } from "../../web-server/src/stopped-question";
import type { ReplyQuote } from "./reply-quote";
import type { NotesMark } from "../../web-server/src/call-notes/shapes";
import type { CallMark } from "./voice/call-line";
import type { PageAskKind } from "../../web-server/src/room-browser/send-words";
import type { ShownPart } from "../../web-server/src/everyday-apps/call-shown";
import type { CardWords } from "../../web-server/src/everyday-apps/card-words";
import type { WrittenSince } from "../../web-server/src/everyday-apps/mail-on-card";
import type { RememberRead } from "./remember-read";
import type { MemorySaveEvent, MemoryUndoLeftNote } from "./memory-surface-copy";
import type { CredentialKey } from "../../web-server/src/model-not-offered";
import type { FolderPanelPress, SuggestedFolder, WorkAsk } from "../../web-server/src/room-box/card-text";
import type { RoundTable } from "../../web-server/src/round-table";
import type { RoomSharing } from "../../web-server/src/shared-room-label";
import type { NoteOrigin } from "../../web-server/src/memory-entries";
import type { CardClosing } from "../../web-server/src/thread-items-by-id";
import type { FailureCause, FailureLineParts, GatewayFind, QuotaWay, Unreached } from "./turn-failure-line";
import type { LearnedSave, MessageSender, QuotedLine, RoomCarried, ShownNote, ShownRoom } from "../../web-server/src/thread-items-by-id";
import type { ConnectorFormField } from "../../web-server/src/connector-form-ask";

export interface AuthProviderStatus {
	id: string;
	name: string;
	configured: boolean;
	source?: "stored" | "runtime" | "environment" | "fallback" | "models_json_key" | "models_json_command";
	label?: string;
	oauth: boolean;
	/** The stored credential is a subscription sign-in (not an API key). */
	signedInWithOAuth?: boolean;
	/** The person's own Claude Code answers on a login that bills every message, not on a plan. */
	billed?: boolean;
	/** An earlier Claude sign-in the app no longer uses, with nothing connected since. */
	signInRetired?: boolean;
	/** ChatGPT only: OpenAI's sign-in for apps, or the one from before it. */
	chatgptSignIn?: "official" | "earlier";
	/** Copilot only: GitHub's own program, or the sign-in from before it. */
	copilotSignIn?: "official" | "earlier";
}

/** What a Copilot sign-in through GitHub's own program shows or asks (copilot-connect.ts on the server). */
export type CopilotStep =
	| { step: "getting"; megabytes: number }
	| { step: "starting" }
	| { step: "code"; url: string; code: string }
	| { step: "may-keep-in-file" };

/** What a Claude plan still needs before it can be used (claude-code-connect.ts on the server). */
export interface ClaudeCodeSetup {
	need: "install" | "update" | "look" | "billed" | "sign-in";
	failed?: true;
	notReached?: true;
	version?: string;
	place?: string;
	minimumVersion?: string;
	command?: string;
	page?: string;
	/** The person had it looked at again, and it stands as before. */
	looked?: true;
}

/** Claude Code on its way, at the person's press, before its sign-in. */
export type ClaudeCodeFetching = "installing" | "updating";

export interface AuthStatusResponse {
	anyConfigured: boolean;
	authDir: string;
	providers: AuthProviderStatus[];
}

export interface WebChatModelOption {
	provider: string;
	model: string;
	label: string;
	recommended?: boolean;
	/** Only its service has named it: this version doesn't know it. */
	fromService?: true;
	contextWindow?: number;
}

export type ContextHealthZone = "green" | "yellow" | "red" | "unknown";

export interface ContextHealthStatus {
	tokens: number | null;
	contextWindow: number | null;
	checkpointTokens: number;
	checkpointPercent: number | null;
	zone: ContextHealthZone;
	source: "runtime-context-usage" | "unknown";
}

export interface WebChatModelStatus {
	ready: boolean;
	selected: WebChatModelOption | null;
	recommended: WebChatModelOption | null;
	models: WebChatModelOption[];
	activeProfileId?: string;
	activeProfileLabel?: string;
	roomRecommended?: WebChatModelOption | null;
	roomModels?: WebChatModelOption[];
	/** Every provider AI setup knows, in its order, with the lists the Model pickers show. */
	providers?: RoomModelProviderView[];
	message: string | null;
}

/** A room's two model rows: the model it talks with, and the model its memory work runs on. */
export type RoomModelTask = "conversation" | "memory";

export interface RoomModelLock {
	provider: string;
	model: string;
}

/** A lock with the names a person reads. */
export interface RoomModelLockView extends RoomModelLock {
	/** The wire label (provider and name in one string); render it through modelDisplayName, never as is. */
	label: string;
	name: string;
	providerLabel: string;
	contextWindow?: number;
}

/** One row: what is stored, what the row is set to, what runs, and why nothing does. */
export interface RoomModelRowView {
	stored: RoomModelLockView | null;
	/** The room's pick, else the default; null only when nothing was ever chosen. */
	chosen: RoomModelLockView | null;
	/** Null while the chosen model cannot run: the room waits, nothing runs in its place. */
	effective: RoomModelLockView | null;
	source: "room" | "default" | "fallback" | "none";
	/** Why nothing runs: the chosen model can't, or ("damaged") the room's model choices can't be read, so nothing is chosen either. */
	reason?: "signed-out" | "not-offered" | "damaged";
	/** Signed out on a key provider or a gateway: its key is gone, so no sign-in brings it back. */
	keyGone?: true;
	/** The server's refusal while the chosen model cannot run: the model, its provider, why, and the way out. */
	refusal?: string;
	/** Memory row only: the offered models too small for this room's memory (on the defaults, for the room named). */
	tooSmall?: Array<{ provider: string; model: string; room?: string }>;
	/** A room's row only: the default it goes back to when its own pick is cleared. */
	default?: RoomModelLockView | null;
}

export type RoomModelsView = Record<RoomModelTask, RoomModelRowView>;
/** The defaults for new rooms: the same two rows. */
export type AiDefaultsView = RoomModelsView;

/** Where a gateway's or a key's models run, as a shared server's admin (or its install) states it. */
export type ModelsRunIn = "eu" | "outside-eu" | "unknown";

export interface RoomModelProviderView {
	id: string;
	label: string;
	/** Signed in or holding a key. */
	ready: boolean;
	/** Claude Code, on a login that bills every message instead of the plan. */
	billed?: true;
	/** The model to offer first where none is recommended. */
	suggested?: string;
	conversation: WebChatModelOption[];
	memory: WebChatModelOption[];
	/** On a shared server only. */
	runsIn?: ModelsRunIn;
}

export interface PersistentRoomPathHashView {
	algorithm: "sha256";
	value: string;
}

export type PersistentRoomWorkspaceRootSource = "manual" | "query-param" | "runtime-state" | "admin-dev" | string;

export interface PersistentRoomWorkspaceRootView {
	id: string;
	displayLabel: string;
	basename: string;
	pathHash: PersistentRoomPathHashView;
	source: PersistentRoomWorkspaceRootSource;
	/** The folder's full path; the server sends it only to a page on this computer. */
	path?: string;
}

export type PersistentRoomWorkspaceAccessMode = "bounded" | "localFiles";

export type PersistentRoomWorkspaceToolSelectionView =
	| { kind: "standard"; allowedToolNames: string[] }
	| { kind: "custom"; allowedToolNames: string[] };

export interface PersistentRoomCapabilityPolicyView {
	schemaVersion: 1;
	policyId: string;
	agentId: string;
	conversationId: string;
	workspaceAccessMode: PersistentRoomWorkspaceAccessMode;
	rootCount: number;
	roots: PersistentRoomWorkspaceRootView[];
	modes: { read: boolean; write: boolean };
	allowedToolNames: string[];
	toolSelection?: PersistentRoomWorkspaceToolSelectionView;
	denySegments: string[];
	pathAccess?: "workspace-only" | "local-files";
	writeEnabled: boolean;
	bashEnabled?: boolean;
	nativePiFilesystemToolsEnabled?: boolean;
}

export interface PersistentRoomWorkspaceDefaultInput {
	root?: string;
	fromList?: boolean;
	displayLabel?: string;
	workspaceAccessMode?: PersistentRoomWorkspaceAccessMode;
	toolSelection?: PersistentRoomWorkspaceToolSelectionView;
	bashEnabled?: boolean;
}

export interface PersistentRoomWorkspaceDefaultResponse {
	agentId: string;
	storage: { kind: string };
	policy: PersistentRoomCapabilityPolicyView | null;
	warnings?: string[];
	deleted?: boolean;
	/** The line to show when this computer has no shell for commands (Windows without Git); null when one is found. */
	shellMissingNote?: string | null;
	/** What would bring this computer its protection; null where nothing is missing or nothing helps. */
	protectionHelp?: string | null;
	/** A room with no folder yet whose first folder comes with commands on. */
	commandsStartOn?: boolean;
	/** The saved folder is there, but it is one no room may use: the room's files and commands stop until another is chosen. */
	folderRefused?: boolean;
	/** The room's protection. Absent on a shared server and on an older server. */
	protection?: PersistentRoomProtection;
}

/** A room's protection as the server reads it. Off with no cause: the person turned it off. */
export interface PersistentRoomBashSettings {
	schemaVersion: 1;
	/** Commands run without asking: Semi and Auto alike. */
	autoApprove: boolean;
	/** A protected room opens public websites without asking, in whichever mode. */
	opensSites?: true;
	/** What was chosen for public websites alone; without it they go with the mode. */
	ownSites?: "open" | "ask";
	updatedAt: string;
}

export type PersistentRoomProtection = { state: "on" } | { state: "off"; cause?: "computer" | "folder" | "unknown" };

export type SystemChooseFolderResponse =
	| { supported: true; cancelled: false; path: string }
	| { supported: true; cancelled: true; path: null };

export interface PersistentAgentAiProfileStatus {
	id: string;
	label: string;
	kind: "builtin" | "gateway" | "custom";
	active: boolean;
	ready: boolean;
	message: string | null;
	issues?: string[];
	provider: {
		id: string;
		configured: boolean;
		source?: AuthProviderStatus["source"];
		label?: string;
		/** The service refused the saved key at the last call, or refused it as made outside a workspace; or the last call found the sign-in gone. */
		keyRefused?: "refused" | "no-workspace" | "signed-out";
		/** The last call could not reach it; "local-connection" is an AI on this computer. */
		unreached?: "connection" | "local-connection";
		/** An AI at an address that was connected without a key. */
		needsNoKey?: true;
		/** Its saved key or sign-in can't be opened on this computer now. */
		closed?: true;
	};
	/** On a shared server only: where its models run, and whether the install set it up (it offers no Remove). */
	runsIn?: ModelsRunIn;
	setByInstall?: boolean;
	requiredModels: Array<{
		provider: string;
		model: string;
		label?: string;
		purpose?: string;
		present: boolean;
		authConfigured: boolean;
	}>;
	processes?: {
		persistentRoom: {
			ready: boolean;
			models: Array<{
				provider: string;
				model: string;
				label?: string;
				present: boolean;
				authConfigured: boolean;
			}>;
		};
	};
}

export interface PersistentAgentAiProfileSelectionStatus {
	activeProfileId: string;
	activeProfile: PersistentAgentAiProfileStatus;
	profiles: PersistentAgentAiProfileStatus[];
	state: {
		path: string;
		source: "file" | "auto" | "default" | "invalid";
		message: string | null;
	};
	customProfiles?: {
		path: string;
		errors: string[];
	};
}

export interface LoginProviderCatalogEntry {
	id: string;
	name: string;
	authTypes: Array<"oauth" | "api_key">;
	configured: boolean;
	profileId: string | null;
	/** The company's own program, which its plan is used through, is on this computer. */
	programHere?: true;
	/** A saved key under a built-in profile this server does not offer: it can only be removed. */
	removeOnly?: boolean;
	/** Its saved key or sign-in can't be opened on this computer now. */
	closed?: boolean;
}

export interface ProviderModelCatalog {
	provider: string;
	providerLabel: string;
	suggested: string;
	note?: string;
	/** The account's own list didn't come: the note says so, and asking again may help. */
	unread?: true;
	models: Array<{
		id: string;
		name: string;
		contextWindow?: number;
		maxTokens?: number;
		suggestedDefault: boolean;
		/** Known from its service alone: this version doesn't list it yet, and may not know its price. */
		new?: true;
		noPrice?: true;
		/** The last day its service has it, as "2026-12-28". */
		until?: string;
	}>;
	/** Ticked by name earlier, and no longer offered by the service. */
	gone?: Array<{ id: string; name: string }>;
}

export interface MaintenanceWorkerModelStatus {
	provider: string;
	model: string;
	label?: string;
}

export interface MaintenanceWorkerProfileStatus {
	id: string;
	label: string;
	provider: {
		id: string;
		label: string;
	};
}

export type CheckpointDensity = "compact" | "standard" | "rich";

export type AbsorbAvailabilityReason = "available" | "not_ready" | "insufficient_recent_context" | "missing_recent_context" | "error";

export interface AbsorbAvailability {
	/** A first read or a discussion turn waiting out a busy Memory model. */
	wait?: { cause: "busy" | "unreached"; detail: string; attempt: number; nextTryAt: string; again?: boolean; provider?: string };
	available: boolean;
	reason: AbsorbAvailabilityReason;
	recentContextEntryCount: number;
	minimumRecentContextEntries: number;
	message: string;
	model?: MaintenanceWorkerModelStatus | null;
	profile?: MaintenanceWorkerProfileStatus;
	writesMemory?: false;
	error?: string;
	/** Memorize v2 adds the session list, the budget and the pre-pass verdict; a v1 server sends none of them. */
	version?: 2;
	sessions?: { id: string; title: string; date: string; tokens: number }[];
	budget?: BudgetState;
	prepass?: { demotionRequired: boolean; entriesOverBudget: number };
	/** A Memorize card waiting for Save or Discard: Memorize opens it. */
	waitingRunId?: string;
}

export interface AbsorbAssessmentFields {
	whatToRemember: string[];
	whatToForget: string[];
	stableMemoryChanges: {
		deepMemory: string[];
		activeItems: string[];
		recentContext: string;
	};
	needsJudgment: string[];
}

export interface AbsorbPromptTelemetry {
	l1bChars: number;
	stableL1bChars: number;
	recentContextChars: number;
	recentContextEntryCount: number;
	recentContextEntryIds: string[];
	promptChars: number;
	promptEstimatedTokens: number;
	sectionPurposeCount: number;
}

export interface AbsorbUsage {
	input?: number;
	output?: number;
	cacheRead?: number;
	cacheWrite?: number;
	totalTokens?: number;
	cost?: number;
}

export interface AbsorbAssessmentResponse {
	agentId: PersistentAgentId;
	writesMemory: false;
	process: {
		type: "absorb-consolidation-worker";
		model: { provider: string; model: string; label?: string };
	};
	availability: AbsorbAvailability;
	/** Absent only on a first read the client could not ask for: without it there is no discussion. */
	source?: AbsorbProposalSourceMetadata;
	assessmentMarkdown: string;
	fields: AbsorbAssessmentFields;
	absorbTelemetry?: AbsorbPromptTelemetry;
	absorbUsage?: AbsorbUsage;
	warnings: string[];
	/** Set when there is no first read, with the reason; the assessment is then "None.". "unreachable" is the client's own: the request itself failed. */
	firstReadMissing?: "failed" | "cut-off" | "too-long" | "too-large" | "unreachable" | "skipped";
	/** With a missing first read the server answered: the conversations waiting, by title and date. The client's own stand-in has none. */
	waitingConversations?: Array<{ title: string; date?: string }>;
	/** The discussion of this first read as it stood (kept on the server until the run starts): a reload comes back to it. */
	keptDiscussion?: { messages: AbsorbDiscussionMessage[]; tokenBudget: AbsorbDiscussionTokenBudget | null };
}

export interface L1bSourceFingerprint {
	algorithm: "sha256";
	value: string;
}

export interface AbsorbProposalSourceMetadata {
	l1bFingerprint: L1bSourceFingerprint;
	generatedAt: string;
}

export interface AbsorbDiscussionSourceMetadata {
	l1bFingerprint: L1bSourceFingerprint;
	checkedAt: string;
}

export type AbsorbDiscussionRole = "user" | "assistant";

export interface AbsorbDiscussionMessage {
	role: AbsorbDiscussionRole;
	content: string;
}

export type AbsorbDiscussionTokenBudgetState = "ok" | "soft_warning" | "hard_stop";

export interface AbsorbDiscussionTokenBudget {
	promptEstimatedTokens: number;
	softWarningTokens: number;
	hardStopTokens: number;
	state: AbsorbDiscussionTokenBudgetState;
	canContinue: boolean;
	canSignOff: boolean;
}

export interface AbsorbDiscussionPromptTelemetry extends AbsorbPromptTelemetry {
	discussionMessageCount: number;
	userMessageChars: number;
}

export interface AbsorbDiscussionTurnResponse {
	agentId: PersistentAgentId;
	writesMemory: false;
	process: {
		type: "absorb-discussion-worker";
		model: { provider: string; model: string; label?: string };
	};
	availability: AbsorbAvailability;
	source: AbsorbDiscussionSourceMetadata;
	message: AbsorbDiscussionMessage;
	absorbDiscussionTelemetry: AbsorbDiscussionPromptTelemetry;
	absorbDiscussionUsage?: AbsorbUsage;
	tokenBudget: AbsorbDiscussionTokenBudget;
	warnings: string[];
}

export interface AbsorbDiscussionSignoffResponse {
	agentId: PersistentAgentId;
	writesMemory: false;
	process: {
		type: "absorb-discussion-worker";
		model: { provider: string; model: string; label?: string };
	};
	availability: AbsorbAvailability;
	source: AbsorbDiscussionSourceMetadata;
	assessmentHandoff: {
		source: "discussion_signoff";
		text: string;
	};
	/** The same sign-off as the fields every fold honours; absent on a server that still answers v1. */
	guidance?: FoldGuidance;
	absorbDiscussionTelemetry: AbsorbDiscussionPromptTelemetry;
	absorbDiscussionUsage?: AbsorbUsage;
	tokenBudget: AbsorbDiscussionTokenBudget;
	warnings: string[];
}

export interface AbsorbApprovalResponse {
	agentId: PersistentAgentId;
	writesMemory: true;
	absorbId: string;
	/** This save under the name the undo route takes; absent on older servers. */
	saveId?: string;
	eventRelPath: string;
	recentContextEntryCount: number;
	memoryBudget?: { budgetTokens: number; reviewTargetEstimatedTokens: number; overBudget: boolean };
	postAbsorb: {
		returnToLauncher: true;
	};
	warnings: string[];
	/** Memorize v2: which sessions were written into memory, which stay for the next update, and how many entries went to the archive. */
	foldedSessions?: string[];
	/** What the saved screen counts, from what the save applied: conversations that became notes, those with nothing to keep, and topics new to memory. */
	notedSessions?: number;
	nothingToKeep?: number;
	newTopics?: number;
	remainingSessions?: string[];
	archivedEntries?: number;
	/** How many of those left for the budget alone (pre-pass plus post-fold demotions), so the saved screen can say so even when nothing folded. */
	archivedForBudget?: number;
	/** How many of those are a note's old text that a newer one replaced, said apart on the saved screen. */
	replacedEntries?: number;
	/** Older values kept as history in the archive, counted apart: no note left memory for them. */
	historyKept?: number;
	/** Summary notes a re-read sorted into topics: archived whole, counted apart. */
	sortedNotes?: number;
	/** The card raised the limit and this save wrote the room setting; the new value. */
	budgetRaisedTo?: number;
	/** Conversations remembered while the run was open: the save was rebased onto the file with them, and they stay waiting. */
	rebasedOnto?: string[];
	/** The save changed what a conversation reads while the room's open conversation had started: that one keeps the memory it started with. */
	openConversationKeepsMemory?: true;
	/** The run's changes that met a note she changed while it ran: each waits for her pick, hers kept meanwhile. */
	held?: HeldChange[];
	/** Every change met a note of hers: nothing was saved, so there is nothing to undo. */
	heldOnly?: true;
}

/** A note as a held change shows it: where it sits and its words. */
export interface HeldNoteSide {
	topic: string;
	section: "Deep Memory" | "Active Items";
	entry: { id: string; text: string; pinned?: boolean };
}

/** A Memorize's or Review's change to a note she changed while it ran: her version (null: she deleted it) and the run's (null: it takes the note out). */
export interface HeldChange {
	id: string;
	runKind: "memorize" | "review" | "chat-learn";
	noteId: string;
	why: "changed-since" | "her-note";
	hers: HeldNoteSide | null;
	run: HeldNoteSide | null;
	/** The other notes of the same merge, as she has them and as the run left them: her pick answers them with this note. */
	together?: Array<{ noteId: string; hers: HeldNoteSide | null; run: HeldNoteSide | null }>;
}

// ── Memory v2 ──────────────────────────────────────────────────────────────
// One entry of the room's memory as every screen shows it. Estimated tokens
// are the product's chars/4, computed by the server; the client never
// re-derives a size or a budget verdict.

export type EntryKind = "event" | "fact" | "practice" | "item";

export interface EntryCard {
	id: string;
	section: "Deep Memory" | "Active Items";
	topic: string;
	kind: EntryKind;
	/** YYYY-MM-DD */
	saved: string;
	/** The session this entry came from, in the server's own id vocabulary; screens word it as a date. */
	from?: string;
	pinned: boolean;
	status?: "open" | "done";
	updated?: string;
	refs?: number;
	/** A note copied from another room: that room as this page is shown it, and the day. */
	copied?: { room: ShownRoom; day: string };
	/** YYYY-MM-DD the room learned what the text says; the line dates "from the chat" and "per ‹source›" by it. */
	learned?: string;
	/** Where the words came from; absent on a note from before, and "yours" never on a shared server. */
	origin?: NoteOrigin;
	/** Her words came from her hand edit, not her Add: only beside origin "you". */
	edited?: true;
	/** What the room read it in: a file's name, a site, an email's sender. */
	source?: string;
	/** YYYY-MM-DD she pinned it; absent on a pin from before, and on a shared server. */
	pinnedOn?: string;
	/** The notes it disagrees with: a kept pair's other note, or the pinned note a learn set it beside. Absent on an older server. */
	disagrees?: string[];
	/** The room follows it, as a way of working. */
	way?: true;
	/** The message it came from can be asked for (fetchNoteMessage). Absent on an older server. */
	said?: true;
	tokens: number;
	/** Full markdown text of the entry, without its metadata line. */
	text: string;
}

/**
 * One row of the archive list on the Memorize and Review cards. The list is
 * stable for the life of a run: a row that stops leaving stays on the list and
 * says so, instead of vanishing under the person's hand.
 */
export type ArchiveRow = EntryCard & {
	/** The current computation moves it to the archive. */
	leaving: boolean;
	/** The person kept it, by id or by topic, for this save only; a keep never pins a note. */
	kept: boolean;
	/** It entered the list because of a keep, an edit or a limit change after the first computation: a replacement. Cleared when it stops leaving. */
	instead: boolean;
	/** "before": left before any conversation was read (the room was already over); "after": left to make room for what was read. Diagnostics only; the screens never show it. */
	phase: "before" | "after";
	/** Position in the demotion order, 0 leaves first. Rows within a topic come rank ascending; topics keep document order. */
	rank: number;
	/** Why the ranking put it here, in a person's words: "not touched since 2 Mar, never recalled, 280 tokens". */
	reason: string;
};

/** The archive list and the keep sets of a run, as both engines report them. */
export interface RunDemotion {
	/** Every note this run ever proposed for the archive, in a stable order: rows are never removed for the life of the run. */
	entries: ArchiveRow[];
	keepIds: string[];
	/** Topics the person protected for this run: no note of these topics leaves. "Deep Memory/Nordwind integration", section and title. */
	keepTopics: string[];
	overageTokens: number;
	/** Open items the pass left in place while the limit was still not met: they are protected outright, and this is what the protection cost. 0 when the limit was met. */
	protectedOpenItems: number;
	/** The counts the card shows; computed by the server, never in the browser. */
	counts: { leaving: number; kept: number; instead: number; staying?: number };
}

/** Where a run leaves the memory limit. */
export interface RunBudget {
	before: number;
	after: number;
	/** The limit this run is computed against: the room's setting, or the value chosen on the card. */
	budgetTokens: number;
	/** The room's saved setting; differs from budgetTokens when the card raised it and Save has not happened yet. */
	savedBudgetTokens: number;
	overBudgetAfter: boolean;
	ceilingTokens: number;
}

export interface ArchivedEntryCard extends EntryCard {
	/** YYYY-MM-DD */
	archived: string;
	/** "stale" and "duplicate" are Review's own reasons; "history" is an older value a newer conversation replaced, which is never restored as current. */
	why: "budget" | "superseded" | "done" | "user" | "stale" | "duplicate" | "history" | "sorted" | "asked" | "update";
	/** YYYY-MM-DD of the conversation that wrote the text, when one dated it. */
	learned?: string;
	/** YYYY-MM-DD the text stopped holding: the day the newer text was learned. */
	until?: string;
	/** A note the chat took out at the person's ask: the conversation and step that took it (forgottenRowKey). */
	askedIn?: string;
	/** An Undo took it out, not a Forget. */
	undone?: true;
	/** The note is still in memory under this id or another version of it, so it cannot be restored. */
	standing?: true;
	/**
	 * A note in use has this row's id, as an archive from before ids were minted against it can file two rows under one:
	 * its Delete takes the row alone, and its earlier versions stay in the history.
	 */
	idInUse?: true;
}

export interface BudgetState {
	reviewTargetTokens: number;
	budgetTokens: number;
	overBudget: boolean;
}

/** The structured sign-off of a memory discussion: what the user asked for, in fields the run honours. */
export interface FoldGuidance {
	pin: string[];
	drop: { session: string; reason: string }[];
	corrections: string[];
	topics: ({ create: string } | { merge: string[]; into: string })[];
	instructions: string[];
}

/** What a person agreed in the Review discussion, carried into the tidy as instructions. */
export interface ReviewGuidance {
	/** Notes or topics to leave exactly as they are. */
	keepAsIs: string[];
	/** Notes or topics to make shorter. */
	shorten: string[];
	/** Notes or topics to move to the archive, with the person's reason when given. */
	remove: string[];
	/** Answers the person gave to the first read's questions. */
	answers: string[];
	/** Any other instruction, one sentence each. */
	instructions: string[];
	/** Topic titles the tidy should cover; empty means every topic the first read flagged. */
	topics: string[];
}

/** How far the tidy goes: wording only, or wording plus what is finished or stale. */
export type ReviewDepth = "wording" | "tidy";

/** Why a review cannot start, when it cannot. */
export type ReviewAvailabilityReason = "available" | "room_busy" | "not_migrated" | "no_notes" | "run_active";

export interface ReviewAvailability {
	available: boolean;
	reason: ReviewAvailabilityReason;
	message: string;
	topics: number;
	notes: number;
	budgetTokens: number;
	reviewTargetTokens: number;
	overBudget: boolean;
	/** Which of the two tidies the screen offers first. */
	recommendedDepth: ReviewDepth;
}

/**
 * The first read, in fields. The three lists are what the screen shows;
 * `topics` is the machine-read list the tidy works from and is never shown.
 */
export interface ReviewAssessmentFields {
	couldBeShorter: string[];
	staleOrContradicts: string[];
	needsYourCall: string[];
	topics: string[];
	/** Notes that say the same thing twice, as sentences; the machine finds them, not the model. Absent on an older server. */
	saysTheSameTwice?: string[];
	/** The same pairs by id and topic, for the tidy; never shown. */
	duplicateNotes?: { ids: [string, string]; topics: [string, string] }[];
	/** Notes that share their words but disagree on a date, a number or a negation, as sentences; the machine finds them. Absent on an older server. */
	disagree?: string[];
	/** The same pairs by id and topic, for the tidy; never shown. */
	conflictNotes?: { ids: [string, string]; topics: [string, string] }[];
	/** Two topic titles that look like one topic, as sentences. Absent on an older server. */
	topicsThatLookTheSame?: string[];
	/** The same pairs by title, for the tidy; never shown. */
	lookAlikeTopics?: { a: string; b: string }[];
	/** One sentence naming the summary notes that still wait in Unsorted, or none. Absent on an older server. */
	waitInUnsorted?: string[];
}

export interface ReviewAssessmentResponse {
	agentId: PersistentAgentId;
	writesMemory: false;
	availability: ReviewAvailability;
	assessmentMarkdown: string;
	fields: ReviewAssessmentFields;
	warnings: string[];
	source: { l1bFingerprint: L1bSourceFingerprint };
	/** The discussion kept with this first read from before a reload, or from another tab. */
	keptDiscussion?: { messages: Array<{ role: "user" | "assistant"; content: string }>; tokenBudget: ReviewDiscussionTokenBudget | null };
	/** Set by the screen when no first read could be made: the tidy reads every topic. */
	firstReadMissing?: boolean;
}

export type ReviewDiscussionTokenBudgetState = "ok" | "soft_warning" | "hard_stop";

export interface ReviewDiscussionTokenBudget {
	promptEstimatedTokens: number;
	softWarningTokens: number;
	hardStopTokens: number;
	state: ReviewDiscussionTokenBudgetState;
	canContinue: boolean;
	canSignOff: boolean;
}

export interface ReviewDiscussionTurnResponse {
	agentId: PersistentAgentId;
	writesMemory: false;
	message: { role: "assistant"; content: string };
	tokenBudget: ReviewDiscussionTokenBudget;
	warnings: string[];
}

export interface ReviewDiscussionSignoffResponse {
	agentId: PersistentAgentId;
	writesMemory: false;
	guidance: ReviewGuidance;
	signoffMarkdown: string;
	warnings: string[];
}

export type AbsorbRunState = "prepass" | "folding" | "budget" | "ready" | "approving" | "saved" | "cancelled" | "failed";

export type AbsorbRunSessionOutcome = "pending" | "folding" | "folded" | "dropped" | "summarized" | "failed" | "skipped";

/** `history`: an older conversation's text that disagreed with a newer note, kept in the archive; memory is unchanged, and `after` is the older text. */
export type AbsorbRunChangeKind = "added" | "updated" | "superseded" | "closed" | "pinned" | "history";

export interface AbsorbRunChange {
	kind: AbsorbRunChangeKind;
	id: string;
	topic: string;
	before?: string;
	after?: string;
	/** An add that created its topic in this run: the first note under a title the memory did not have. */
	newTopic?: true;
	/** An add next to a note the person pinned ("pinned"), or one that may disagree with a note already in memory ("may-disagree"): tagged, and the automatic save waits. */
	beside?: "pinned" | "may-disagree";
	/** A tagged add: the other note's first line as memory holds it now, for the line under the row. */
	besideLine?: string;
	/** A tagged add: the day the other note's text was learned, and this note's own, when known. */
	besideLearned?: string;
	learned?: string;
	/** history: the note the older value yielded to, and its first line as memory holds it now. */
	of?: string;
	ofLine?: string;
	/** A tagged add whose other note, or itself, is going to the archive ("leaving"), whose other note this update closes ("closed") or is no longer in memory ("gone"), or that this update closes later itself ("self-closed"): no Replace is offered. */
	besideState?: "leaving" | "gone" | "closed" | "self-closed";
	/** A tagged add the person chose to put in place of the other note at the save. Absent means Keep both. */
	choice?: "replace";
	/** superseded: which value replaced which and why, when the old and the new text disagree on a date, a number or a negation. */
	reason?: string;
}

export interface AbsorbRunSession {
	id: string;
	title: string;
	date: string;
	outcome: AbsorbRunSessionOutcome;
	/** dropped: why nothing was kept; failed: the product sentence; skipped: the user's own instruction. */
	reason?: string;
	summary?: { added: number; updated: number; superseded: number; closed: number };
	changes?: AbsorbRunChange[];
	attempts: number;
}

export interface AbsorbRun {
	runId: string;
	/** A Forget erased words this run read: it was stopped or discarded whole, and nothing of it was saved. */
	discardedByForget?: true;
	agentId: PersistentAgentId;
	state: AbsorbRunState;
	startedAt: string;
	updatedAt: string;
	progress: { folded: number; total: number; current?: { id: string; title: string } };
	sessions: AbsorbRunSession[];
	/** The summary notes the run re-reads after its conversations, each row keyed by the NOTE's id. Absent from a server that has none. */
	rereads?: AbsorbRunSession[];
	/** The notes an older Memorize left in Unsorted and the topic this run sorted each under; one can be moved before Save. Absent when there were none. */
	sorted?: Array<{ id: string; text: string; topic: string }>;
	/** With `sorted`: the topics this update saves, its new ones included, for Move's list. */
	topics?: string[];
	/** Entries archived before any model call, because the room was already over its budget. Diagnostics and the older smokes; the card reads `demotion` alone. */
	prepass: { demoted: EntryCard[] };
	budget: RunBudget;
	/** The archive list, stable for the run, with the keep sets and the counts the card shows. */
	demotion: RunDemotion;
	candidate: { sourceFingerprint: L1bSourceFingerprint; estimatedTokens: number } | null;
	/** The sign-off this run was started with, echoed so the card can list it; null when nothing was asked for. */
	guidance: FoldGuidance | null;
	/** The instructions that asked to remove an entry they name, and whether the run did it before Save. */
	requests?: Array<{ text: string; done: boolean; several?: true; entry?: string }>;
	/**
	 * A room whose memory had no entry ids: the run gave them in memory and the
	 * approval write performs the migration. A note for the card, never a blocker
	 * — it must not keep an otherwise clean update off the automatic path.
	 */
	migration: { pending: boolean; entriesAssigned: number } | null;
	warnings: string[];
	usage?: { input?: number; output?: number; totalTokens?: number; cost?: number };
	/** failed: one product sentence. */
	error?: string;
	/**
	 * The run stopped before every conversation was read because the Memory
	 * model was not answering, or was busy or at its usage limit. What finished
	 * is on the card; the rest wait. Absent otherwise.
	 */
	/** `key`: a signed-out key connection's key is missing, or saved and refused. `unreached`: not answering because no connection opened, or because the model runs on this computer. `gateway`: the company gateway the model runs through, as AI setup names it. */
	stop?: { kind: "outage" | "restart"; model: { provider: string; model: string }; cause: MemoryModelStopCause; key?: CredentialKey; unreached?: Unreached; quotaWay?: QuotaWay; gateway?: string; gatewayFind?: GatewayFind };
	/** A busy Memory model being waited out: the card says when the next try is. */
	wait?: { cause: "busy" | "unreached"; detail: string; attempt: number; nextTryAt: string; again?: boolean; provider?: string };
}

/** Why a Memorize or Review run stopped on its Memory model: the notice's sentence and its buttons follow it. */
export type MemoryModelStopCause = "not-answering" | "busy" | "signed-out" | "quota" | "not-offered" | "not-on-account" | "region-or-plan" | "spending-limit" | "gateway-refused" | "gateway-not-found" | "restarted";

/** The 202 answer to a v2 propose: the run to poll, not a finished draft. */
export interface AbsorbRunStart {
	runId: string;
}

// ── Review v2 ──────────────────────────────────────────────────────────────
// Review tidies notes that are already in memory: it says the same things in
// fewer words and, at the deeper setting, moves what is finished or stale to
// the archive. Every note keeps its id, its date and its pin.

export type ReviewRunState = "prepass" | "tidying" | "budget" | "ready" | "approving" | "saved" | "cancelled" | "failed";

export type ReviewRunChangeKind = "shortened" | "merged" | "archived" | "closed" | "moved" | "pinned" | "topic_folded";

export interface ReviewRunChange {
	id: string;
	section: "Deep Memory" | "Active Items";
	topic: string;
	kind: ReviewRunChangeKind;
	/** The note's words before, or — for a move — the topic it came from; for a fold, the topic folded away. */
	before?: string;
	/** The note's words after, or — for a move — the topic it now sits under; for a fold, the topic that took its notes. */
	after?: string;
	/** archived and closed: the reason the archive row carries. */
	why?: string;
	/** merged: the notes that became this one, the surviving id first. */
	mergedFrom?: string[];
	/** topic_folded: how many notes the fold moved; the row's id is the first of them. */
	notesMoved?: number;
	/** archived as duplicate: the note that already says it, and the topic it sits under. */
	duplicateOf?: { id: string; topic: string };
	/** merged, when the merge resolved two notes that disagreed: which value replaced which and why, shown under the row. */
	reason?: string;
	/** merged, for the same rows: the note that left, and the topic it sat under. */
	conflictWith?: { id: string; topic: string };
}

/** A group of topics whose tidy never came back in a form the memory could accept. */
export interface ReviewRunLeftAsIs {
	topics: string[];
	reason: string;
}

/** The structured sign-off of the Review discussion, echoed back on the run. */
export interface ReviewGuidance {
	keepAsIs: string[];
	shorten: string[];
	remove: string[];
	answers: string[];
	instructions: string[];
	topics: string[];
}

export interface ReviewRun {
	runId: string;
	/** A Forget erased words this run read: it was stopped or discarded whole, and nothing of it was saved. */
	discardedByForget?: true;
	agentId: PersistentAgentId;
	state: ReviewRunState;
	depth: ReviewDepth;
	startedAt: string;
	updatedAt: string;
	/** Groups finished of groups planned, and the topic the run is on now. */
	progress: { group: number; groups: number; label?: string };
	/** The topics this run set out to tidy, in document order. */
	topics: string[];
	changes: ReviewRunChange[];
	leftAsIs: ReviewRunLeftAsIs[];
	budget: RunBudget;
	/** The archive list, stable for the run, with the keep sets and the counts the card shows. */
	demotion: RunDemotion;
	candidate: { sourceFingerprint: L1bSourceFingerprint; estimatedTokens: number } | null;
	/** What the person agreed in the discussion; null when nothing was asked for. */
	guidance: ReviewGuidance | null;
	/** The "move to the archive" lines this save would not carry out. */
	removeNotDone?: string[];
	/**
	 * A room whose memory had no note ids: the run gave them in memory and the
	 * approval write performs the migration. A note for the card, never a blocker.
	 */
	migration: { pending: boolean; entriesAssigned: number } | null;
	warnings: string[];
	usage?: { input?: number; output?: number; totalTokens?: number; cost?: number };
	/** failed: one product sentence. */
	error?: string;
	/** The run stopped before every group was tidied because the Memory model cannot be reached: the card shows the one notice. */
	/** `key`: a signed-out key connection's key is missing, or saved and refused. `unreached`: not answering because no connection opened, or because the model runs on this computer. `gateway`: the company gateway the model runs through, as AI setup names it. `failing`: the same failure twice in a row. */
	stop?: { kind: "outage" | "restart"; model: { provider: string; model: string }; cause: MemoryModelStopCause; key?: CredentialKey; unreached?: Unreached; quotaWay?: QuotaWay; gateway?: string; gatewayFind?: GatewayFind } | { kind: "failing"; model: { provider: string; model: string }; cause: "repeated"; key?: undefined; unreached?: undefined; quotaWay?: undefined; gateway?: undefined; gatewayFind?: undefined };
	/** A busy Memory model being waited out: the card says when the next try is. */
	wait?: { cause: "busy" | "unreached"; detail: string; attempt: number; nextTryAt: string; again?: boolean; provider?: string };
}

/** The 202 answer to starting a review: the run to poll. */
export interface ReviewRunStart {
	runId: string;
}

export interface ReviewRunApprovalResponse {
	agentId: PersistentAgentId;
	writesMemory: true;
	reviewId: string;
	/** This save under the name the undo route takes — the same value as `reviewId`. */
	saveId: string;
	eventRelPath: string;
	memoryBudget: { budgetTokens: number; reviewTargetEstimatedTokens: number; overBudget: boolean };
	topicsTidied: number;
	notesChanged: number;
	archivedEntries: number;
	/** How many of those left for the budget alone, so the saved screen can say so. */
	archivedForBudget: number;
	/** The card raised the limit and this save wrote the room setting; the new value. */
	budgetRaisedTo?: number;
	/** Conversations remembered while the run was open; the save kept them waiting. */
	rebasedOnto?: string[];
	/** The save changed what a conversation reads while the room's open conversation had started: that one keeps the memory it started with. */
	openConversationKeepsMemory?: true;
	warnings: string[];
	/** The run's changes that met a note she changed while it ran: each waits for her pick, hers kept meanwhile. */
	held?: HeldChange[];
	/** Every change met a note of hers: nothing was saved, so there is nothing to undo. */
	heldOnly?: true;
}

/** What a room says about Review before anything starts. */
export interface ReviewStatusResponse {
	/** A first read or a discussion turn waiting out a busy Memory model. */
	wait?: { cause: "busy" | "unreached"; detail: string; attempt: number; nextTryAt: string; again?: boolean; provider?: string };
	agentId: PersistentAgentId;
	available: boolean;
	/** Why not, in the product's own words; absent when it is available. */
	reason?: string;
	topics: number;
	notes: number;
	budget: BudgetState;
	/** "tidy" when the memory is over its limit, else "wording". */
	recommendedDepth: ReviewDepth;
	writesMemory: false;
	/** A card waiting for Save or Discard, a restarted one included. */
	waitingRunId?: string;
}

export interface MemoryEntriesTopicGroup {
	section: "Deep Memory" | "Active Items";
	title: string;
	entries: EntryCard[];
}

export interface SavedSummary {
	id: string;
	/** "" when nothing dates it. */
	saved: string;
	text: string;
}

/** Where a room's move of its older memory stands: owed before her first message, at work on the server right now, stopped half way, or waiting for Memory to be on; and its steps done of them all. */
export interface MemoryMoveProgress {
	state: "owed" | "at-work" | "stopped" | "memory-off";
	done: number;
	of: number;
}

export interface MemoryEntriesResponse {
	budget: BudgetState;
	/** A room in a conversation reads its memory but cannot be written to; the reason is the server's own sentence. */
	readOnly?: boolean;
	reason?: string;
	topics: MemoryEntriesTopicGroup[];
	/** What the room's person is called, for notes that name them (notes-to-you.ts); absent on a shared server. */
	you?: { name: string; calledBy: string };
	/** The summaries Remember saved that are not notes yet, newest first: read-only. Absent when none waits. */
	summaries?: SavedSummary[];
	/** Present only while the move is owed or unfinished, Memory on or off; never on a shared server. */
	move?: MemoryMoveProgress;
	/** `history`: of `count`, the older values kept as history, which never left memory. */
	archive: { count: number; history?: number; byTopic: { section: string; topic: string; count: number; earliest: string; latest: string }[] };
	/** The lines of deletes asked in the chat whose Undo was pressed, by their key (forgottenRowKey): they read back after a reload. */
	undoneInChat?: string[];
	/** What all rooms read (Settings, Instructions) for each note given to them, by its id: other words than the note's where it changed since. */
	inAllRooms?: Record<string, string>;
}

export interface MemoryArchiveResponse {
	entries: ArchivedEntryCard[];
	/** The archived stamp to pass back as `before` for the next page. */
	next?: string;
}

export interface MemoryEntryWriteResponse {
	/** Absent only on an add sent again whose note was deleted since. */
	entry: EntryCard;
	budget: BudgetState;
	/** The same request sent again after its answer was lost: it had landed, and nothing was written this time. */
	alreadySaved?: true;
}

export interface MemoryEntryDeleteResponse {
	archived: ArchivedEntryCard;
	budget: BudgetState;
	/** A delete sent again after its answer was lost: the note was in the archive already. */
	alreadySaved?: true;
}

/** What the server answers when a change is taken back: one note's row, or a whole Memorize or Review save. */
export interface MemoryUndoResponse {
	agentId: PersistentAgentId;
	/** The undo's own id in the room's memory history. */
	undoId: string;
	/** The undo changed what a conversation reads while a started conversation is open: that one keeps the memory it started with. */
	openConversationKeepsMemory?: true;
	/** The save taken back, and the one note of it when only that row was undone. */
	undone: { saveId: string; kind: NonNullable<MemorySaveEvent["undoneKind"]>; approvedAt: string; note?: string };
	/** The same Undo was sent before and went through then: nothing was written this time. */
	alreadyUndone?: true;
	/** The save's notes that changed again since, left as they are. */
	left: MemoryUndoLeftNote[];
	memoryBudget: { budgetTokens: number; reviewTargetEstimatedTokens: number; overBudget: boolean };
	/** Conversations back in Recent Context now the save is taken back. */
	recentContextCount: number;
	/** The save had raised the limit and nobody changed it since: the undo put it back to this. */
	limitLoweredTo?: number;
}

export type CheckpointTranscriptRuntimeKind = "transcript-recap-v1" | "pi-session-jsonl";

export interface BaseCheckpointTranscriptSourceMetadata {
	activeThreadId: string;
	runtimeKind: CheckpointTranscriptRuntimeKind;
	l1bFingerprint: L1bSourceFingerprint;
	transcriptFingerprint: L1bSourceFingerprint;
	transcriptItemCount: number;
}

export interface PiSessionCheckpointTranscriptSourceMetadata extends BaseCheckpointTranscriptSourceMetadata {
	runtimeKind: "pi-session-jsonl";
	sessionId: string;
	sessionFileRelPath: string;
	bootPromptSnapshotRelPath: string;
	bootPromptSha256: string;
	leafId: string | null;
	runtimeL1bFingerprint: L1bSourceFingerprint;
}

export interface LegacyCheckpointTranscriptSourceMetadata extends BaseCheckpointTranscriptSourceMetadata {
	runtimeKind: "transcript-recap-v1";
}

export type CheckpointTranscriptSourceMetadata = PiSessionCheckpointTranscriptSourceMetadata | LegacyCheckpointTranscriptSourceMetadata;

export interface PersistentAgentCheckpointRuntimeBoundary {
	closedThreadId: string;
	closedReason: "checkpoint";
	closedAt: number;
	closedByCheckpointId: string;
	oldRuntime: PersistentAgentThreadRuntime;
	newThreadId: string;
	newRuntime: PersistentAgentPiSessionJsonlThreadRuntime;
}

export interface CheckpointApprovalResponse {
	agentId: PersistentAgentId;
	conversationId: string;
	sessionId: string;
	checkpointId: string;
	writesMemory: true;
	eventRelPath: string;
	recentContextEntryCount: number;
	runtimeBoundary: PersistentAgentCheckpointRuntimeBoundary;
	postCheckpoint: {
		canContinue: true;
		canRest: true;
		activeThreadId: string;
		runtime: PersistentAgentPiSessionJsonlThreadRuntime;
	};
	warnings: string[];
	/** The save had already landed (another window, or a Save after a crash): this window does not switch over. */
	alreadySaved?: boolean;
}

export interface PersistentAgentMementoRuntimeBoundary {
	closedThreadId: string;
	closedReason: "memento";
	closedAt: number;
	closedByMementoId: string;
	oldRuntime: PersistentAgentThreadRuntime;
	newThreadId: string;
	newRuntime: PersistentAgentPiSessionJsonlThreadRuntime;
}

/** Room settings → Instructions: the user's standing text for how the room works. */
export interface PersistentRoomInstructions {
	/** Normalized text; "" when the room has no instructions. */
	text: string;
	fingerprint: string | null;
	updatedAt: string | null;
	/** Set when something sits at the file's path but cannot be read as the file; new conversations start without it. */
	unreadable?: string;
}

export interface PersistentRoomInstructionsResponse {
	agentId: PersistentAgentId;
	instructions: PersistentRoomInstructions;
	/** The cap the server enforces; the pane counts against the same number. */
	maxChars: number;
	/** The global instructions and this room's switch for them. Absent on an older server. */
	global?: {
		instructions: PersistentRoomInstructions;
		enabled: boolean;
		/** When this room last flipped its switch; null when it never did (the default, on). */
		updatedAt: string | null;
	};
}

/** Settings → General → Instructions for all rooms: the one text every room follows before its own, unless a room switched it off. */
export interface GlobalInstructionsResponse {
	instructions: PersistentRoomInstructions;
	maxChars: number;
}

export interface PersistentAgentMementoBoundaryResponse {
	agentId: PersistentAgentId;
	conversationId: string;
	mementoId: string;
	writesMemory: false;
	eventRelPath: string;
	runtimeBoundary: PersistentAgentMementoRuntimeBoundary;
	postMemento: {
		canContinue: true;
		canRest: true;
		activeThreadId: string;
		runtime: PersistentAgentPiSessionJsonlThreadRuntime;
	};
	memory: {
		l1bMutated: false;
		l1bFingerprint: L1bSourceFingerprint;
	};
	warnings: string[];
}

export interface CheckpointProposalResponse {
	agentId: PersistentAgentId;
	conversationId: string;
	sessionId: null;
	writesMemory: false;
	process: {
		type: "checkpoint-compression-worker";
		parentConversationId: string;
		model: WebChatModelOption;
	};
	density: CheckpointDensity;
	targetTokens: { min?: number; max: number };
	fields: {
		title: string;
		sessionArc: string;
		body: string;
		parked: string;
	};
	preview: {
		title: string;
		summary: string;
		keyPoints: string[];
		hasParkedItems: boolean;
	};
	proposedRecentContext: string;
	estimatedTokens: number;
	/** The model the next conversation continues on once this is saved, kept with the job that made it; Save sends it back untouched. */
	continueOn?: RoomModelLock & { jobId: string };
	compressionTelemetry: {
		l1bChars: number;
		l1bWithoutRecentContextChars: number;
		recentContextChars: number;
		recentContextEntryCount: number;
		transcriptChars: number;
		promptChars: number;
		promptEstimatedTokens: number;
		shortSessionMode?: "none" | "short" | "very-short";
		effectiveTargetTokens?: { min?: number; max: number };
	};
	compressionUsage?: {
		input?: number;
		output?: number;
		cacheRead?: number;
		cacheWrite?: number;
		totalTokens?: number;
		cost?: number;
	};
	/** How Remember read the conversation (one pass or parts), and by which model. */
	rememberRead?: RememberRead;
	source: CheckpointTranscriptSourceMetadata;
	warnings: string[];
}

export type PersistentAgentRuntimeStateValue = "idle" | "active" | "standby";
export type PersistentAgentThreadStateValue = "active" | "standby" | "closed";
export type PersistentAgentThreadOrigin = "launcher" | "home" | "sidequest" | "checkpoint" | "memento" | "unknown";
export type PersistentAgentThreadClosedReason = "checkpoint" | "memento";
export type PersistentAgentRuntimeBoundaryReason = "checkpoint" | "memento";

export type PersistentAgentId = string;

export interface PersistentAgentRuntimeState {
	schemaVersion: 1;
	agentId: PersistentAgentId;
	state: PersistentAgentRuntimeStateValue;
	activeThreadId: string | null;
	model: { provider: string; model: string; label?: string } | null;
	updatedAt: number;
}

export interface PersistentAgentTranscriptRecapThreadRuntime {
	kind: "transcript-recap-v1";
}

export interface L1bSourceFingerprint {
	algorithm: "sha256";
	value: string;
}

export interface PersistentAgentPiSessionJsonlThreadRuntime {
	kind: "pi-session-jsonl";
	sessionId: string;
	sessionFileRelPath: string;
	bootPromptSnapshotRelPath: string;
	bootPromptSha256: string;
	l1bFingerprint: L1bSourceFingerprint;
	/** sha256 of the instructions layer the thread booted with, null for none; absent on records from before the field. */
	instructionsFingerprint?: string | null;
	createdAt: number;
	leafId?: string;
}

export type PersistentAgentThreadRuntime = PersistentAgentTranscriptRecapThreadRuntime | PersistentAgentPiSessionJsonlThreadRuntime;

/** Which of the person's screens took the room from this one; "window" when the server doesn't say. */
export type RoomScreen = "phone" | "computer" | "window";

/** One part of a chat's earlier messages, as `GET .../threads/:threadId/earlier` answers: none when nothing earlier is kept. */
export interface EarlierMessagesAnswer {
	segment: { seq: number; items: unknown[]; adopted?: true; from?: string } | null;
	/** Whether an older part may follow this one. */
	more: boolean;
	/** Parts skipped because they could not be read. */
	unreadable: number;
}

/** One closed part of a conversation, as the page shows it. */
export interface EarlierPart {
	seq: number;
	items: ChatItem[];
	/** An earlier conversation read in place: its items are its own, whatever their ids. */
	adopted?: true;
	/** That earlier conversation's id: a delete names what went by the conversation that held it. */
	from?: string;
}

/** The chat's earlier messages the page has loaded for one conversation, held apart from the items it saves. */
export interface EarlierMessages {
	/** The room and conversation they belong to. */
	key: string;
	/** The parts loaded, oldest first. */
	parts: EarlierPart[];
	/** The oldest part loaded, by its number; null before the first. */
	oldest: number | null;
	more: boolean;
	/** Raised each time the page asks again from the newest, so a reply to an ask made before is not taken. */
	generation: number;
}

export interface PersistentAgentThreadRecord {
	schemaVersion: 1;
	threadId: string;
	agentId: PersistentAgentId;
	state: PersistentAgentThreadStateValue;
	closedReason?: PersistentAgentThreadClosedReason;
	closedAt?: number;
	closedByCheckpointId?: string;
	closedByMementoId?: string;
	origin: PersistentAgentThreadOrigin;
	model: { provider: string; model: string; label?: string };
	runtime: PersistentAgentThreadRuntime;
	/**
	 * Frontend display cache. For `runtime.kind === "transcript-recap-v1"` only,
	 * this also remains the legacy bounded recap input. It is not future canonical
	 * runtime continuity truth.
	 */
	items: unknown[];
	/** The items a delete took out of this conversation: a window that still shows one leaves it out. */
	deleted?: string[];
	/** Consult MR-5 pending-transfer queue (§2.3); omitted when empty. */
	pendingHandoffs?: string[];
	createdAt: number;
	updatedAt: number;
}

export type PersistentAgentActiveTurnStateValue = "idle" | "running" | "cancelling";
export type PersistentAgentActiveTurnTerminalReason = "completed" | "cancelled" | "failed" | "disconnect_cancelled";

export interface PersistentAgentActiveTurnState {
	state: PersistentAgentActiveTurnStateValue;
	turnId?: string;
	startedAt?: number;
	connectionId?: string;
	lastTerminalReason?: PersistentAgentActiveTurnTerminalReason;
	updatedAt: number;
}

export interface PersistentAgentActiveThreadSummary {
	threadId: string;
	state: PersistentAgentThreadStateValue;
	origin: PersistentAgentThreadOrigin;
	runtime: PersistentAgentThreadRuntime;
	itemCount: number;
	hasUserVisibleTurns: boolean;
	/** A message of the person's with words in it, Remember's rule (thread-items-by-id.ts hasUserMessage). */
	hasUserMessage?: boolean;
	preparedByBoundary: PersistentAgentRuntimeBoundaryReason | null;
	preparedByCheckpoint: boolean;
	/** Still empty, so its first message runs on the room's conversation pick. */
	followsConversationPick?: boolean;
	activeTurn?: PersistentAgentActiveTurnState;
	inFlight?: boolean;
	working?: boolean;
	cancelling?: boolean;
}

export type PersistentRoomScheduleStatus = "never_run" | "success" | "error" | "blocked" | "missed";
export type PersistentRoomScheduleType = "once" | "interval" | "cron";

export interface PersistentRoomScheduleJob {
	id: string;
	name: string;
	enabled: boolean;
	type: PersistentRoomScheduleType;
	schedule: string;
	prompt: string;
	createdAt: string;
	updatedAt: string;
	lastRunAt: string | null;
	lastStatus: PersistentRoomScheduleStatus | null;
	lastError: string | null;
	nextRunAt: string | null;
	/** Only tells the person when there is something new. */
	tellOnlyNew?: boolean;
	/** Its runs teach the room nothing. */
	memoryOff?: boolean;
	/** The zone its daily or weekly time is read in, where that isn't the server's. */
	timeZone?: string;
	/** In a room shared with others, who set it up, as the conversation names them to this reader. */
	setUpBy?: MessageSender;
	/** The Create of the chat's card that made it; absent on a shared server. */
	offer?: string;
}

export interface PersistentRoomScheduleSummary {
	executionEnabled: false;
	totalCount: number;
	enabledCount: number;
	nextRunAt: string | null;
	lastRunAt: string | null;
	lastStatus: PersistentRoomScheduleStatus | null;
	lastError: string | null;
}

export interface PersistentRoomSchedulesResponse {
	roomId: PersistentAgentId;
	executionEnabled: false;
	jobs: PersistentRoomScheduleJob[];
	summary: PersistentRoomScheduleSummary;
	/** The zone the server reads daily and weekly times in. */
	timeZone: string;
	/** Each reminder that came due, by its id. Absent after a change, and on a shared server. */
	reminders?: Record<string, DueReminder>;
}

/** When a reminder last came due, and whether the person ticked it off since. */
export interface DueReminder { dueAt: string; saidAt?: string; done?: true }

export type PersistentRoomBackgroundRunStatus = "queued" | "running" | "deferred" | "blocked" | "succeeded" | "failed" | "cancelled";
export type PersistentRoomBackgroundRunKind = "scheduled-prompt" | "room-consult" | "global-memory-refresh";
export type PersistentRoomBackgroundRunTrigger = "manual" | "schedule-due" | "system";

export interface PersistentRoomBackgroundRunModelView {
	provider: string;
	model: string;
	label?: string;
}

export interface PersistentRoomBackgroundRunTargetView {
	kind: "resume-thread" | "fresh-thread" | "no-room-mutation" | "none";
	roomId?: string;
	threadId?: string;
	model?: PersistentRoomBackgroundRunModelView;
	modelPolicyKey?: string;
}

export interface PersistentRoomBackgroundRunSourceView {
	scheduleId?: string;
	trigger: PersistentRoomBackgroundRunTrigger;
	dueAt?: string;
}

export interface PersistentRoomBackgroundRunArtifactSummaryView {
	hasInput: boolean;
	hasOutput: boolean;
	hasEvents: boolean;
}

export interface PersistentRoomBackgroundRunLeaseSummaryView {
	claimedAt: string;
	expiresAt: string;
	heartbeatAt?: string;
	active: boolean;
}

export interface PersistentRoomBackgroundRunReadinessSummaryView {
	checkedAt: string;
	expiresAt?: string;
	result: "ready" | "deferred" | "blocked" | "cancelled" | "failed";
	reason: string;
	message?: string;
}

export interface PersistentRoomBackgroundRunView {
	runId: string;
	kind: PersistentRoomBackgroundRunKind;
	roomId: PersistentAgentId;
	source: PersistentRoomBackgroundRunSourceView;
	status: PersistentRoomBackgroundRunStatus;
	reason?: string;
	message?: string;
	createdAt: string;
	updatedAt: string;
	queuedAt?: string;
	startedAt?: string;
	finishedAt?: string;
	attempts: number;
	lease?: PersistentRoomBackgroundRunLeaseSummaryView;
	readiness?: PersistentRoomBackgroundRunReadinessSummaryView;
	target?: PersistentRoomBackgroundRunTargetView;
	artifacts?: PersistentRoomBackgroundRunArtifactSummaryView;
	warnings: string[];
	/** `ai`: why the AI didn't answer, as facts; the desktop's only. */
	error?: { code: string; message: string; ai?: RunAiFailure };
}

export interface PersistentRoomBackgroundRunHistorySummary {
	totalReturned: number;
	latestCreatedAt: string | null;
	latestUpdatedAt: string | null;
	byStatus: Partial<Record<PersistentRoomBackgroundRunStatus, number>>;
}

export interface PersistentRoomBackgroundRunsResponse {
	roomId: PersistentAgentId;
	filters: {
		scheduleId?: string;
		status?: PersistentRoomBackgroundRunStatus;
		limit: number;
	};
	ordering: "createdAt_desc";
	runs: PersistentRoomBackgroundRunView[];
	/** Each task's newest run, however many newer runs push it out of runs. */
	latestRuns: PersistentRoomBackgroundRunView[];
	summary: PersistentRoomBackgroundRunHistorySummary;
}

export interface SiteName { host: string; port: number }

export interface PersistentRoomScheduleCreateRequest {
	name: string;
	type?: PersistentRoomScheduleType;
	schedule: string;
	prompt: string;
	enabled?: boolean;
	tellOnlyNew?: boolean;
	memoryOff?: boolean;
	/** The zone the person's page is in, with a daily or weekly time. */
	timeZone?: string;
	/** Sites the room has opened before, for its tasks to open from now on. */
	openSites?: SiteName[];
}

export interface PersistentRoomScheduleUpdateRequest {
	name?: string;
	type?: PersistentRoomScheduleType;
	schedule?: string;
	prompt?: string;
	enabled?: boolean;
	/** Switched on only if, at this write, it is still a one-time task switched off because its time went by while its room was archived. */
	switchOnIfMissed?: true;
	tellOnlyNew?: boolean;
	memoryOff?: boolean;
	timeZone?: string;
	openSites?: SiteName[];
}

/** A room as a list of its tasks names it. */
export type ScheduledRoom = Pick<PersistentAgentStatus, "id" | "displayName" | "temporary" | "sharing" | "waitsForYou" | "lastUsedAt">;

/** A task's run; in the list over all rooms, a finished one with its answer as one line. */
export type ScheduledRun = PersistentRoomBackgroundRunView & {
	answer?: string;
	/** The pages it couldn't open, nobody being there to allow them, and the sites they are on, while those still aren't allowed. */
	/** What became of a step it left for the person's yes, a mail to send above all: it stands with the long jobs. */
	held?: "waits" | "failed" | "no" | "done";
	closed?: { pages: number; sites: string[]; /** This person may allow them here. */ mayAllow: boolean };
};

/** One run of a task that has ended: a tick, or what kept it from one. */
export interface PastTaskRun { runId: string; roomId: string; jobId: string; at: string; as: "done" | "bad" | "no" }

/** Every task of every room this person may see. */
export interface ScheduledTasksResponse {
	timeZone: string;
	rooms: { room: ScheduledRoom; jobs: PersistentRoomScheduleJob[]; runs: ScheduledRun[]; /** A time each task was due and won't run for any more, as this computer slept or exxperts was closed for days. */ skipped?: Record<string, { dueAt: string; why: "slept" | "closed" }>; /** The finished runs before the newest, of the last 24 hours. */ earlier?: ScheduledRun[]; /** When each task was due whose run for that time hasn't begun, by its id. */ due?: Record<string, string>; /** Each reminder that came due, by its id. */ reminders?: Record<string, DueReminder>; unread?: true }[];
}

export interface PersistentRoomScheduleManagementResponse extends PersistentRoomSchedulesResponse {
	managementOnly: true;
	notice: string;
	job?: PersistentRoomScheduleJob;
	removed?: PersistentRoomScheduleJob;
}

export interface PersistentAgentStatus {
	id: PersistentAgentId;
	/** Its door, kept on the computer (room-look-store.ts); absent from an older one. */
	look?: RoomLook;
	exists: boolean;
	/** A temporary chat: it notes nothing, and goes with its files once it is ended or exxperts closes. */
	temporary?: true;
	status: "missing" | "ready" | "needs_absorb" | "error";
	/** The room list leaves it out; the one-room status carries it. */
	root?: string;
	runtime: PersistentAgentRuntimeState;
	activeThread: PersistentAgentActiveThreadSummary | null;
	/** A detached turn landed its answer while no session was connected; the server clears it when a session next binds to the room. */
	unseenLandedAnswer?: { threadId: string; turnId: string; terminalReason: "completed" | "failed"; landedAt: number; origin?: "detached-turn" | "scheduled-run"; /** All that is unopened is what this due reminder's run said. */ reminder?: { id: string; name: string } };
	/** The room list only: the reminder the room said within the last minutes, whether anybody has seen it or not. */
	reminded?: { turnId: string; id: string; name: string };
	/** exxperts closed before the room's last answer was finished, and nobody has opened the room since. */
	stoppedEarly?: true;
	/** Set when this room is currently open or busy in another surface (browser, or scheduled background work). */
	activeLock?: { surface: "web" | "scheduler" | string; acquiredAt: number } | null;
	/** The web lock is held by a detached turn still cooking with NO client attached, so stepping back in is offered; a room genuinely open in another window stays locked out. */
	answeringDetached?: boolean;
	/** The room can't go on without this person: a question of its running answer or a long job, or its browser; false for anyone else in the room, and after a restart. */
	waitsForYou?: boolean;
	/** What that card asks, in the card's own words on one line; absent while nothing waits, and on an older server. */
	asks?: string;
	/** What it waits for is in its browser: the words it was handed over with, such as a sign-in. */
	waitsInBrowser?: string;
	/** Only a long job of the room waits, which All rooms' jobs show with what it asks. */
	waitsInJob?: true;
	/** A long job of the room is at work, or ended (`at`) and the person hasn't looked in since. */
	longJob?: { is: "works" | "done" | "failed"; name: string; at?: number };
	/** What its newest long job came to, read or not. `words`: what became of a step that waited for a yes. */
	jobEnd?: { is: "done" | "failed" | "no" | "stopped"; name: string; words?: string; at: number };
	/** What its running answer does now, in a few words: "Reading casadorio.example". */
	stepNow?: string;
	/** What the room's chat last asked when exxperts was closed on it, and that got no answer: it needs the person until they write, ask again or set it aside. */
	stoppedQuestion?: StoppedQuestion;
	/** On a shared server: the asker's role, whose room it is and whether it is new to them; absent on the desktop. */
	sharing?: RoomSharing;
	/** When the room at this address was made: a room made again at a gone room's address has a new one. */
	createdAt?: number;
	/** When a turn last started in this room, through any door, or the estimate below; null when the room has neither (never used, or archived before it was given an estimate). Read by the "Recently used" order and each door's "Used" line. */
	lastUsedAt: string | null;
	/** True while `lastUsedAt` is an estimate rather than a turn's stamp: the newest change of any conversation somebody spoke in, given once to a room that was in use before stamps existed. The room's first turn replaces it. The room list leaves it out; the one-room status carries it. */
	lastUsedIsEstimate?: boolean;
	/** The room is one continuous chat: deleting messages and clearing the screen are offered there. */
	oneChat?: boolean;
	/** The last message the person put out of view with Clear screen. */
	clearedUpTo?: string;
	/** The room list only: the newest message the chat shows, as one line. `someone`: on a shared server, another person in the room, `name` where it is known. Absent for a chat with none in view, and on an older server. */
	lastMessage?: { from: "you" | "someone" | "room"; name?: string; /** `name` is a scheduled task's. */ task?: true; words: string; at: string; /** What the person had said, where the room's answer is as short as "Got it". */ asked?: string; /** What its answer leaves to the person: the question it ends with, or the tasks nobody has created (web-server room-last-message.ts). */ wants?: { is: "answer"; words: string } | { is: "create"; name: string; others?: string[]; here?: true; asks?: string }; /** The task created from that answer. */ created?: string };
	displayName?: string;
	description?: string;
	/** The room list leaves it out; the one-room status carries it. */
	role?: string;
	/** The room list leaves it out; the one-room status carries it. */
	model?: { provider: string; model: string } | string;
	/** The room's two model rows, resolved on the server. */
	models?: RoomModelsView;
	/** What stands under the room's message box, for its first moment on screen: the room list only. */
	messageBox?: {
		model: RoomModelLockView | null;
		effort: { level: string; ladder: Array<{ level: string; label: string }> } | null;
		noPictures?: true;
		memory?: { on: boolean; paused?: "sign-in" | "choose-model" };
	};
	/** The room list leaves it out; the one-room status carries it. */
	l1a?: { path: string; exists: boolean; bytes?: number };
	/** The room list keeps `sections` only; the one-room status carries the rest. */
	l1b: { path?: string; exists?: boolean; bytes?: number; sections: string[]; missingSections?: string[] };
	/** The room list leaves it out; the one-room status carries it. */
	sectionRegistry?: { path: string; exists: boolean; missingSections: string[] };
	recentContext: { fullEntries: number; softCap: number; hardCap: number; blockCap?: number };
	memoryStatus: {
		recentContextCount: number;
		recentContextSoftCap: number;
		recentContextHardCap: number;
		recentContextLevel: "empty" | "ok" | "approaching_soft_cap" | "at_soft_cap" | "hard_cap";
		lastCheckpointId: string | null;
		lastCheckpointAt: string | null;
		/** The latest memory write of any kind; null while the memory is still the creation scaffold. */
		lastMemoryWriteAt?: string | null;
		/** Notes Memorize has work for with no conversation waiting: to sort into topics, or to read again. Absent on an older server. */
		notesToSort?: number;
	};
	/** How many open items the room's memory holds; absent on an older server. */
	openItems?: number;
	/** The first of them in one line. */
	firstOpenItem?: string;
	/** How many notes its Memory tab shows, open items among them; absent on an older server. */
	notes?: number;
	scheduleSummary: PersistentRoomScheduleSummary;
	/** The room list leaves it out; the one-room status carries it. */
	promptBudget?: {
		l0EstimatedTokens: number;
		l1aEstimatedTokens: number;
		l1bEstimatedTokens: number;
		l2EstimatedTokens: number;
		bootEstimatedTokens: number;
		state: "healthy" | "warning" | "pressure" | "hard";
		thresholds: { warning: number; pressure: number; hard: number };
	};
	/** The room list leaves it out; the one-room status carries it. */
	memoryBudgetTokens?: number;
	// The room saves a clean Memorize without the card, and its Start skips the first read.
	fastPathSecondApproval?: boolean;
	// Server-computed budget condition. The budget binds on the review target
	// (Deep Memory + Active Items); render this block, never re-derive the
	// comparison client-side.
	memoryBudget?: { budgetTokens: number; reviewTargetEstimatedTokens: number; overBudget: boolean };
	errors: string[];
	warnings: string[];
}

export interface PersistentAgentCreateRequest {
	displayName: string;
	userName: string;
	preferredUserAddress?: string;
	mode?: string;
	/** The door the person saw while they made it. */
	look?: RoomLook;
	/** The name came from the first job by rule, nobody typed it: the room's AI may give it a better one. */
	nameSuggested?: true;
	/** They asked for another door than the one the name gives. */
	doorChosen?: true;
	/** A temporary chat, which the server names itself. */
	temporary?: true;
}

export interface PersistentAgentCreateResponse {
	agent: {
		id: PersistentAgentId;
		agentId: PersistentAgentId;
		displayName: string;
		description?: string;
		role: string;
		templateId: string;
		root: string;
		status: PersistentAgentStatus["status"];
	};
	status: PersistentAgentStatus;
	created: string[];
	warnings: string[];
}

export interface PersistentAgentRenameResponse {
	agentId: PersistentAgentId;
	displayName: string;
	previousDisplayName: string;
	updatedAt: number;
	dryRun: boolean;
	/** True only when both constitution anchors (heading + Identity line) matched the old name and were rewritten. */
	constitutionUpdated: boolean;
	constitutionAnchors: { heading: boolean; identity: boolean };
	memoryUpdated: boolean;
	archivedL1b: string | null;
}

export interface PersistentAgentArchiveRequest {
	confirmation: string;
	reason?: string;
}

export interface PersistentAgentArchiveResponse {
	agentId: PersistentAgentId;
	archivedAt: number;
	status: "archived";
}

/** Real numbers for the danger zone and the archived-rooms list: conversations = threads, memories = the notes the Memory view lists, jobs = the jobs that ran beside the chat, scheduledTasks = the room's schedules, files = the shelf, documents = shelf files the room itself produced. */
export interface PersistentAgentLifecycleCounts {
	conversations: number;
	memories: number;
	jobs: number;
	scheduledTasks: number;
	files: number;
	documents: number;
}

/** The files the app keeps for the room, which go with it; `more` where the count stopped short. */
export interface RoomOwnFolderFiles {
	files: number;
	more: boolean;
}

export interface PersistentAgentLifecycleCountsResponse {
	agentId: PersistentAgentId;
	/** Null when a part of the room could not be read: no number is better than a wrong 0. */
	counts: PersistentAgentLifecycleCounts | null;
	/** Only on the computer itself, and only with files in it. */
	ownFolder?: RoomOwnFolderFiles;
	/** It keeps files, and how many isn't told: on another device, or where they couldn't be counted. */
	filesUncounted?: true;
}

export interface ArchivedPersistentAgentSummary {
	id: PersistentAgentId;
	displayName?: string;
	archivedAt: number;
	archivedReason?: string;
	counts: PersistentAgentLifecycleCounts;
	/** As on the room list. */
	sharing?: RoomSharing;
}

export interface PersistentAgentRestoreResponse {
	agentId: PersistentAgentId;
	restoredAt: number;
	status: "ready";
	/** Enabled schedule jobs that resume with the room — at their next natural time, never immediately. */
	enabledSchedules: number;
	/** One-shot jobs whose time passed while archived: disabled and marked missed, they need a new time. */
	missedOnceSchedules: number;
	/** Set when the schedule store could not be re-anchored — overdue jobs may still fire once. */
	scheduleNotice?: string;
}

/** Why a purge was refused with 409 — the wire contract for the danger flows' retry/decline logic. */
export type PersistentAgentPurgeBusyReason = "room_lock" | "turn_in_flight" | "detached_cooking" | "specialist_running";

export interface PersistentAgentPurgeResponse {
	agentId: PersistentAgentId;
	purgedAt: number;
	status: "purged";
	removedTaskFolders: number;
	removedBackgroundRuns: number;
	/** What became of the files the app kept for it: "later" where one is still open, so the next start deletes them, "kept" where they are still at `keptAt`. */
	ownFolder?: "deleted" | "later" | "kept";
	keptAt?: string;
	/** Targets the OS refused to remove after the room dir was gone; reasons are error codes, never paths. */
	failed: { target: string; reason: string }[];
}

/** `landed`: the server wrote or confirmed this item under an id both sides share (thread-items-by-id.ts); only the server sets it. */
export type ChatItem = ChatItemOfKind & { landed?: true };

type ChatItemOfKind =
	// `ts` (epoch ms) is when the item was born; absent on items written before
	// the field existed, which then show no date/time on hover.
	// `steered`: the room took it while it answered (its id is the queued message's, steer-route.ts bubbleIdOf), so it is part of that answer's turn.
	// `afterAnswer`: it went in once the answer's last message asked for no step, so it starts an answer of its own (deletable-message.ts).
	// `sender`: on a shared server, who sent it as this page is shown it; only the server sets it, and a save never writes it.
	| { kind: "user"; id: string; text: string; ts?: number; attachments?: { name: string; bytes: number; extension: string }[]; steered?: true; afterAnswer?: true; sender?: MessageSender; /** Said in the call that began then (epoch ms). */ call?: number; /** What it replies to, as the server shows it (reply-quote.ts). */ quotes?: readonly ReplyQuote[]; /** Sent by this scheduled task, not by a person; no time for one the person started. */ task?: { name: string; dueAt?: string } }
	// `stoppedAt`: a Stop kept this many characters of the answer's words; the rest of its text is the Stop note.
	| { kind: "assistant"; id: string; text: string; ts?: number; streaming?: boolean; stoppedAt?: number }
	// The model thinking before it answers: drawn only, never saved. `ms` once it has ended; its words live in thinking-text-store.ts.
	| { kind: "thinking"; id: string; ts: number; ms?: number; redacted?: true }
	| {
			kind: "tool";
			id: string;
			name: string;
			args: any;
			/** "writing": the model is still writing the call, and `args` holds the label's fields so far (`sizeSoFar` for a file); never saved so. "stopped" is a tool call that never finished because the turn was stopped: not a failure, and not a result. */
			status: "writing" | "running" | "done" | "error" | "stopped";
			result?: string;
			/** Tool result `details` object, when the server sends one (e.g. fetch_url title/finalUrl). */
			details?: any;
			/** What a room's yes on this step gave was taken back with Remove or Turn off: saved, so the line under it stays true. */
			takenBack?: boolean;
			/** When the step began (epoch ms), as the server stamped its start. */
			startedAt?: number;
			/** When it ended, by the same clock, so the row shows its own time: drawn only, never saved. */
			endedAt?: number;
			/** A browser step: when the room waited in it for the person to give the browser back, the last one open while it still does. Drawn only. */
			yours?: { from: number; to?: number }[];
			/** A browser step: there is a page to look at. Drawn only. */
			pageShows?: true;
			/** The call's id, which a connector's question names, so the question sits on this step. */
			callId?: string;
	  }
	| {
			kind: "approval";
			id: string;            // chat item id
			requestId: string;     // server-side ui_request id
			uiKind: "confirm" | "select" | "input" | "site" | "outside" | "run" | "folder" | "commands" | "computer" | "connector" | "form" | "pages" | "plan";
			title: string;
			/** A folder card: the access it asks for, whether the room has a folder of its own, whether Choose a folder… still works, and the line a refused pick left. */
			access?: "read" | "write";
			roomHasFolder?: boolean;
			canChoose?: boolean;
			line?: string;
			/** A commands card: which line it shows, and whether its yes is Turn on anyway. */
			commandsLine?: "in-box" | "in-box-read-only" | "no-box" | "unprotected";
			anyway?: boolean;
			/** A card for a computer of the room's own: which computer it runs in, and what is left to download, 0 where another room has one. */
			on?: "mac" | "other";
			downloadBytes?: number;
			/** A site or connector card: whether the answer may last for the room; for the web reader's card the page's address, hidden characters already written out. */
			lasting?: boolean;
			/** A connector card: the connector's name as shown, and what the room would send (one line of JSON, whole, hidden characters already written out). */
			connector?: string;
			sent?: string;
			/** The same in parts, for a tool of an everyday app. */
			parts?: ShownPart[];
			/** A mail or an event: the words the person may change on the card, whether they did, what the same people got since, and the state a yes names. */
			/** What a research job would do, before it starts. */
			plan?: JobPlanView;
			words?: CardWords;
			changed?: true;
			since?: WrittenSince[];
			stamp?: number;
			/** A connector card: the connector marks the tool read-only (no risk line), or as not destructive (`destructive: false`, the softer line); and the call that asks, whose step the card belongs to. */
			readOnly?: true;
			destructive?: false;
			/** A connector card: the same may have been done already, though nobody knows. */
			mayBeDone?: true;
			toolCallId?: string;
			/** A connector card that a page in the room's browser asks, its site in `connector`: what it is about, the room's step, and what the page itself asks. */
			page?: { kind: PageAskKind; asks?: string; shows?: string; before?: string; wrote?: string; again?: string; earlier?: string; missing?: string };
			/** A connector's form (also `connector`, its message in `message`, and `toolCallId`): its fields, and the server's line under each field whose value didn't fit, drawn only. */
			fields?: ConnectorFormField[];
			fieldLines?: Record<string, string>;
			address?: string;
			/** The question before a picture, whose words stand in `detail`: what it costs and who gets what. */
			picture?: string[];
			/** The run-outside and run questions: the command and the model's reason, hidden characters already written out. */
			command?: string;
			reason?: string;
			/** The run question: the folder its command runs in, hidden characters already written out. */
			folder?: string;
			message?: string;
			detail?: string;
			options?: string[];
			placeholder?: string;
			done?: string;         // set after user answers; we keep card visible
			/** The question ended with nobody there to answer it: shown resolved, never sent. "withdrawn": a connector's form its connector stopped waiting for. */
			unanswered?: boolean | "withdrawn";
			/** Stop answered the question for the person: shown resolved, and its step says it was not done. */
			stopped?: true;
			/** On a shared server, how the server saw the card close as answered or chosen: the card's words are built from it. */
			closed?: CardClosing;
			/** When it was asked, by this page's clock: a message the person started typing after this declines it (question-keys.ts), and the wait for the answer begins. */
			openedAt?: number;
			/** When the room asked it, by this page's clock, also where the page came to it later. */
			waitsFrom?: number;
			/** When it stopped asking, by this page's clock: from `waitsFrom` until then the room waited for the person, which no step's time counts. */
			answeredAt?: number;
			/** When the server last sent this card, by this page's clock: the panel's pause counts from the later of this and `openedAt`. Drawn only. */
			shownAt?: number;
			/** A folder card the server is working on a press for (its window open, or a folder being looked at): which press. Drawn only. */
			choosing?: FolderPanelPress | null;
			/** A folder card's folder, as the server shows it: its real name and path, whether one click may give it and the file the room named in it; or only the room's own words for a place. Drawn only. */
			suggested?: SuggestedFolder;
			/** The room would work in that folder from now on, and could do this there. */
			work?: WorkAsk;
			/** A site or commands card whose yes couldn't be saved: the line it shows with its buttons back. Drawn only. */
			failure?: string;
			/** When the server says it was asked, by its clock (epoch ms): the card shows how long it has waited. */
			askedAt?: number;
			/** A shared room's question this page can't answer, drawn waiting with no answers: in another person's answer it waits for them (`name`, null when unknown), with `refused` once an answer from here was refused; in a schedule's run, which is no one's answer, for the room's owner and editors (`editors`); on a device that can only view, for the person elsewhere (`viewOnly`); on a screen another one took the room from, for the person at that one (`screen`). Drawn only, never saved. */
			waitingFor?: { name: string | null; refused?: true } | { editors: true } | { viewOnly: true } | { screen: RoomScreen };
			/** A shared room's question in a person's answer: that person (`name`, null when unknown), saved so the card says who answered it, and `here` on that person's own page, drawn only. */
			askedBy?: { name: string | null; here?: true };
	  }
	// `details`: a failed turn's line keeps the provider's own sentence, keys masked, behind Details.
	// `returnedId`: the line of a message no longer in the conversation, by the id its not-sent copy is held under.
	// `failure` and `provider`: what the newest line's buttons are decided from; `detailsFrom`: whose words Details shows.
	// `parts`: a failure line's words, the cause first; its text is built from them and from where the message is.
	// `messageAbove`: the failed message and what its turn showed stay above, and Try again continues that turn; `messageBack`: it is back in the box; `messageHeld`: it went back to its sender as their held message.
	// `ts`: when the server wrote the line, where it says (a room's line, a note).
	// `stopTold`: a room's line saying who stopped an answer; the answer above it then draws no stop mark of its own.
	// `stopMine`: the same line for the person who stopped it: drawn as the answer's stop mark where the answer keeps none of its own.
	// `call`: where a call with the room began, or ended (voice/call-line.ts).
	// `forOthers`: a failure line of a turn another person asked for: drawn as a plain mark under the part of the answer that showed, or not at all.
	| { kind: "system"; id: string; text: string; ts?: number; level?: "info" | "error"; details?: string; quotaWay?: QuotaWay; gatewayFind?: GatewayFind; returnedId?: string; failure?: FailureCause; provider?: string; /** The scheduled run it ended, which has the way on (task-ways.ts). */ task?: string; detailsFrom?: string; parts?: FailureLineParts; messageAbove?: true; messageBack?: true; messageHeld?: true; note?: ShownNote; passing?: true; stopTold?: true; stopMine?: true; forOthers?: true; call?: CallMark; callNotes?: NotesMark; learned?: LearnedSave; startedFrom?: { room: ShownRoom; carried: RoomCarried; undo: boolean; made?: string; /** Waits in the message box until something is said there. */ firstJob?: string }; startedHere?: { room: ShownRoom }; quote?: { room: ShownRoom; day: string; messages: QuotedLine[] } }
	| {
			// Consult MR-5 (§4.4): the permanent thread item left by a transfer.
			// `l1bFingerprint` is the `algorithm:value` string — machine provenance
			// that lives here and in the handoff block only; the UI never renders it.
			kind: "consult";
			id: string;
			targetRoomId: string;
			targetDisplayName: string;
			question: string;
			answer: string;
			l1bFingerprint: string;
			consultedAt: number;
			transferred: true;
			/** The consult it came from (the card's last id): a second Add of the same consult adds nothing. */
			consultId?: string;
			/** Several rooms asked at once: each one's answer and how they compare; `answer` has it all in words (round-table.ts). */
			table?: RoundTable;
			/** The server joined it by itself (the desktop): an edit of the message before it leaves it, for the edited message to bring. */
			joined?: true;
			// Stacked consult (§8.4): the whole conversation, oldest-first, present
			// only for N≥2 transfers. The flat fields above mirror the LATEST exchange.
			// Legacy/N=1 items omit this and keep rendering from the flat fields.
			exchanges?: {
				question: string;
				answer: string;
				l1bFingerprint: string;
				consultedAt: number;
			}[];
	  }
	| {
			// Specialist MR "V6" (delegation contract spec §2.2): the permanent thread
			// item a specialist-task transfer leaves behind. `taskId` + `generatedAt`
			// are provenance kept here and in the handoff block (the durable record —
			// unlike the card face, the thread item may show the template id + date).
			// ONE representative thumbnail rides the item: the FIRST artifact's
			// write-time thumbnail (a `data:` URI) if the card had one; full
			// per-artifact thumbnails stay card-side.
			kind: "task";
			id: string;
			taskId: string;
			template: string;
			/**
			 * Registry template version, threaded from task_started for the §2.2
			 * block; optional because items persisted before the hardening pass
			 * predate the field (readers fall back to 1).
			 */
			templateVersion?: number;
			templateLabel: string;
			title: string;
			summary: string;
			artifacts: { relativePath: string; bytes: number; extension: string }[];
			thumbnailDataUri?: string;
			generatedAt: string;
			transferred: true;
	  };
