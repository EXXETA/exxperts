import * as crypto from "node:crypto";
import type { RunAiFailure } from "./run-after-limit.js";
import * as fs from "node:fs";
import * as path from "node:path";
import { parseFrontmatter, writeFileAtomic } from "@exxeta/exxperts-runtime";
import { productAppStatePath } from "../../../pi-package/product-state-paths.js";
import { SPENDING_LIMIT_CODE } from "./spending-limit-words.js";

export type BackgroundRunKind = "scheduled-prompt" | "room-consult" | "global-memory-refresh";
export type BackgroundRunStatus = "queued" | "running" | "deferred" | "blocked" | "succeeded" | "failed" | "cancelled";
export type BackgroundRunTrigger = "manual" | "schedule-due" | "system";

export type BackgroundRunScope =
	| { kind: "persistent-room"; roomId: string }
	| { kind: "room-consult"; sourceRoomId: string; targetRoomId: string }
	| { kind: "global-memory" };

export interface BackgroundRunModelLock {
	provider: string;
	model: string;
	label?: string;
}

export interface BackgroundRunLease {
	workerId: string;
	token: string;
	claimedAt: string;
	expiresAt: string;
	heartbeatAt?: string;
}

export type BackgroundRunReadinessResult = "ready" | "deferred" | "blocked" | "cancelled" | "failed";

export interface BackgroundRunReadinessChecks {
	schedule?: "enabled" | "missing" | "disabled" | "unreadable";
	room?: "ready" | "deferred" | "blocked";
	modelPolicy?: "ready" | "blocked" | "not_applicable";
	runtimeModel?: "ready" | "model_not_found" | "provider_not_connected" | "not_checked";
}

export interface BackgroundRunReadiness {
	checkedAt: string;
	expiresAt?: string;
	result: BackgroundRunReadinessResult;
	reason: string;
	message?: string;
	workerId?: string;
	target?: BackgroundRunTarget;
	model?: BackgroundRunModelLock;
	checks?: BackgroundRunReadinessChecks;
}

export interface BackgroundRunTarget {
	kind: "resume-thread" | "fresh-thread" | "no-room-mutation" | "none";
	roomId?: string;
	threadId?: string;
	model?: BackgroundRunModelLock;
	modelPolicyKey?: "scheduledRoom" | string;
}

export interface BackgroundRunArtifacts {
	inputRelPath?: string;
	outputRelPath?: string;
	eventRelPath?: string;
}

export interface BackgroundRunRecord {
	version: 1;
	runId: string;
	kind: BackgroundRunKind;
	scope: BackgroundRunScope;
	source: {
		schedulerJobId?: string;
		trigger: BackgroundRunTrigger;
		dueAt?: string;
	};
	status: BackgroundRunStatus;
	reason?: string;
	message?: string;
	createdAt: string;
	updatedAt: string;
	queuedAt?: string;
	startedAt?: string;
	finishedAt?: string;
	attempts: number;
	revision?: number;
	lease?: BackgroundRunLease;
	readiness?: BackgroundRunReadiness;
	target?: BackgroundRunTarget;
	artifacts?: BackgroundRunArtifacts;
	warnings: string[];
	error?: { code: string; message: string; ai?: RunAiFailure };
}

export interface CreateBackgroundRunInput {
	runId?: unknown;
	kind: BackgroundRunKind;
	scope: BackgroundRunScope;
	source: {
		schedulerJobId?: unknown;
		trigger: BackgroundRunTrigger;
		dueAt?: unknown;
	};
	status?: BackgroundRunStatus;
	reason?: unknown;
	message?: unknown;
	target?: BackgroundRunTarget;
	artifacts?: BackgroundRunArtifacts;
	warnings?: unknown[];
	error?: { code: unknown; message: unknown; ai?: unknown };
	now?: Date;
}

export interface UpdateBackgroundRunInput {
	status?: BackgroundRunStatus;
	reason?: unknown;
	message?: unknown;
	startedAt?: unknown;
	finishedAt?: unknown;
	attempts?: unknown;
	target?: BackgroundRunTarget | null;
	artifacts?: BackgroundRunArtifacts | null;
	warnings?: unknown[];
	error?: { code: unknown; message: unknown; ai?: unknown } | null;
	now?: Date;
}

export interface ListBackgroundRunsOptions {
	kind?: BackgroundRunKind;
	scope?: BackgroundRunScope;
	status?: BackgroundRunStatus;
	schedulerJobId?: string;
	limit?: number;
}

export interface FindBackgroundRunByScheduledOccurrenceInput {
	roomId: unknown;
	schedulerJobId: unknown;
	dueAt: unknown;
}

export interface ClaimBackgroundRunLeaseInput {
	runId: unknown;
	workerId: unknown;
	token?: unknown;
	now?: Date;
	leaseMs?: unknown;
}

export interface ExtendBackgroundRunLeaseInput {
	runId: unknown;
	token: unknown;
	now?: Date;
	leaseMs?: unknown;
}

export interface UpdateClaimedBackgroundRunStatusInput {
	runId: unknown;
	token: unknown;
	status: BackgroundRunStatus;
	reason?: unknown;
	message?: unknown;
	startedAt?: unknown;
	finishedAt?: unknown;
	target?: BackgroundRunTarget | null;
	artifacts?: BackgroundRunArtifacts | null;
	warnings?: unknown[];
	error?: { code: unknown; message: unknown; ai?: unknown } | null;
	readiness?: BackgroundRunReadiness | null;
	now?: Date;
	clearLease?: boolean;
}

export interface RecoverExpiredBackgroundRunLeasesInput {
	now?: Date;
	limit?: unknown;
	kind?: BackgroundRunKind;
	scope?: BackgroundRunScope;
	/** A run that still works in this process: a computer that slept wakes with its lease run out, and it goes on. */
	stillRuns?: (runId: string) => boolean;
	/** Asked for each run whose lease ran out: an ending cancels the run with it instead of deferring it to run again. */
	endInsteadOfRetry?: (record: BackgroundRunRecord) => { reason: string; message: string } | null;
}

export interface ListClaimableScheduledPromptBackgroundRunsOptions {
	now?: Date;
	limit?: unknown;
	scope?: BackgroundRunScope;
	schedulerJobId?: string;
}

const STORE_VERSION = 1 as const;
const BACKGROUND_RUNS_ROOT_DIRNAME = "background-runs";
const RUNS_DIRNAME = "runs";
const RUN_ID_PATTERN = /^bg_[a-f0-9]{32}$/;
const SAFE_ID_PATTERN = /^[a-z0-9][a-z0-9_-]{0,119}$/;
// Conversation ids carry a time stamp with a capital T and Z (postcp_20261011T150343Z_ab12cd).
const THREAD_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,119}$/;
const MAX_REASON_LENGTH = 120;
const MAX_MESSAGE_LENGTH = 1000;
const MAX_WORKER_ID_LENGTH = 240;
const MAX_LEASE_TOKEN_LENGTH = 240;
const MAX_REL_PATH_LENGTH = 240;
const DEFAULT_LIST_LIMIT = 100;
const MAX_LIST_LIMIT = 1000;
const DEFAULT_LEASE_MS = 5 * 60 * 1000;
const MIN_LEASE_MS = 1;
const MAX_LEASE_MS = 24 * 60 * 60 * 1000;
const MUTATION_LOCK_DIRNAME = ".mutation-lock";
// Locks are held only across one read-modify-write of run.json (milliseconds); anything this old is a
// crash leftover (SIGKILL/power loss skips the release) and must be reclaimable or the run's mutations
// stall forever. Kept far above any plausible pause of a live holder.
const MUTATION_LOCK_STALE_MS = 30 * 60 * 1000;

export function backgroundRunsRootPath(): string {
	return productAppStatePath(BACKGROUND_RUNS_ROOT_DIRNAME);
}

export function backgroundRunsDirectoryPath(): string {
	return path.join(backgroundRunsRootPath(), RUNS_DIRNAME);
}

export function generateBackgroundRunId(): string {
	return `bg_${crypto.randomBytes(16).toString("hex")}`;
}

export function generateBackgroundRunLeaseToken(): string {
	return crypto.randomBytes(32).toString("base64url");
}

export function isValidBackgroundRunId(value: unknown): boolean {
	const runId = String(value ?? "").trim();
	return RUN_ID_PATTERN.test(runId);
}

export function validateBackgroundRunId(value: unknown): string {
	const runId = String(value ?? "").trim();
	if (!isValidBackgroundRunId(runId)) throw new Error(`invalid background run id: ${runId || "(empty)"}`);
	return runId;
}

export function backgroundRunRecordPath(runIdRaw: unknown): string {
	const runId = validateBackgroundRunId(runIdRaw);
	const root = path.resolve(backgroundRunsDirectoryPath());
	const file = path.resolve(root, runId, "run.json");
	if (file !== root && !file.startsWith(root + path.sep)) throw new Error("background run path escaped run root");
	return file;
}

function normalizeNow(now: Date | undefined): Date {
	const date = now ? new Date(now) : new Date();
	if (Number.isNaN(date.getTime())) throw new Error("invalid background run reference time");
	return date;
}

function readRecordText(file: string): string | null {
	try {
		return fs.readFileSync(file, "utf-8");
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
		throw new Error(`failed to read background run record: ${(error as Error).message}`);
	}
}

function readJsonFile(file: string): unknown {
	const text = readRecordText(file);
	if (text === null) return null;
	try {
		return JSON.parse(text);
	} catch (error) {
		throw new Error(`failed to read background run record: ${(error as Error).message}`);
	}
}

function atomicWriteJson(file: string, value: unknown): void {
	fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
	finishedRuns.delete(path.basename(path.dirname(file)));
	writeFileAtomic(file, `${JSON.stringify(value, null, 2)}\n`, { hiddenTemp: true });
}

function requireNonEmptyString(value: unknown, label: string, maxLength?: number): string {
	const normalized = String(value ?? "").trim();
	if (!normalized) throw new Error(`${label} is required`);
	if (maxLength && normalized.length > maxLength) throw new Error(`${label} must be ${maxLength} characters or less`);
	return normalized;
}

function optionalString(value: unknown, label: string, maxLength?: number): string | undefined {
	if (value === undefined || value === null) return undefined;
	const normalized = String(value).trim();
	if (!normalized) return undefined;
	if (maxLength && normalized.length > maxLength) throw new Error(`${label} must be ${maxLength} characters or less`);
	return normalized;
}

function requireIsoDateString(value: unknown, label: string): string {
	const text = String(value ?? "").trim();
	if (!text || Number.isNaN(new Date(text).getTime())) throw new Error(`invalid background run ${label}`);
	return text;
}

function optionalIsoDateString(value: unknown, label: string): string | undefined {
	if (value === undefined || value === null) return undefined;
	return requireIsoDateString(value, label);
}

function normalizeIsoDateString(value: unknown, label: string): string {
	return new Date(requireIsoDateString(value, label)).toISOString();
}

function validateSafeId(value: unknown, label: string, pattern = SAFE_ID_PATTERN): string {
	const text = String(value ?? "").trim();
	if (!pattern.test(text)) throw new Error(`invalid background run ${label}: ${text || "(empty)"}`);
	return text;
}

function validateKind(value: unknown): BackgroundRunKind {
	if (value !== "scheduled-prompt" && value !== "room-consult" && value !== "global-memory-refresh") throw new Error("invalid background run kind");
	return value;
}

function validateStatus(value: unknown): BackgroundRunStatus {
	if (value !== "queued" && value !== "running" && value !== "deferred" && value !== "blocked" && value !== "succeeded" && value !== "failed" && value !== "cancelled") {
		throw new Error("invalid background run status");
	}
	return value;
}

function validateTrigger(value: unknown): BackgroundRunTrigger {
	if (value !== "manual" && value !== "schedule-due" && value !== "system") throw new Error("invalid background run trigger");
	return value;
}

function normalizeScope(value: unknown): BackgroundRunScope {
	if (!value || typeof value !== "object") throw new Error("invalid background run scope");
	const raw = value as Partial<BackgroundRunScope>;
	if (raw.kind === "persistent-room") return { kind: "persistent-room", roomId: validateSafeId((raw as { roomId?: unknown }).roomId, "room id") };
	if (raw.kind === "room-consult") {
		return {
			kind: "room-consult",
			sourceRoomId: validateSafeId((raw as { sourceRoomId?: unknown }).sourceRoomId, "source room id"),
			targetRoomId: validateSafeId((raw as { targetRoomId?: unknown }).targetRoomId, "target room id"),
		};
	}
	if (raw.kind === "global-memory") return { kind: "global-memory" };
	throw new Error("invalid background run scope kind");
}

function normalizeModel(value: unknown): BackgroundRunModelLock {
	if (!value || typeof value !== "object") throw new Error("invalid background run model lock");
	const raw = value as Partial<BackgroundRunModelLock>;
	return {
		provider: requireNonEmptyString(raw.provider, "model provider", 120),
		model: requireNonEmptyString(raw.model, "model", 240),
		...(optionalString(raw.label, "model label", 240) ? { label: optionalString(raw.label, "model label", 240) } : {}),
	};
}

function normalizeLease(value: unknown): BackgroundRunLease {
	if (!value || typeof value !== "object") throw new Error("invalid background run lease");
	const raw = value as Partial<BackgroundRunLease>;
	return {
		workerId: requireNonEmptyString(raw.workerId, "lease worker id", MAX_WORKER_ID_LENGTH),
		token: requireNonEmptyString(raw.token, "lease token", MAX_LEASE_TOKEN_LENGTH),
		claimedAt: requireIsoDateString(raw.claimedAt, "lease claimedAt"),
		expiresAt: requireIsoDateString(raw.expiresAt, "lease expiresAt"),
		...(optionalIsoDateString(raw.heartbeatAt, "lease heartbeatAt") ? { heartbeatAt: optionalIsoDateString(raw.heartbeatAt, "lease heartbeatAt") } : {}),
	};
}

function validateReadinessResult(value: unknown): BackgroundRunReadinessResult {
	if (value !== "ready" && value !== "deferred" && value !== "blocked" && value !== "cancelled" && value !== "failed") throw new Error("invalid background run readiness result");
	return value;
}

function normalizeReadinessChecks(value: unknown): BackgroundRunReadinessChecks {
	if (!value || typeof value !== "object") throw new Error("invalid background run readiness checks");
	const raw = value as BackgroundRunReadinessChecks;
	const checks: BackgroundRunReadinessChecks = {};
	if (raw.schedule !== undefined) {
		if (raw.schedule !== "enabled" && raw.schedule !== "missing" && raw.schedule !== "disabled" && raw.schedule !== "unreadable") throw new Error("invalid background run readiness schedule check");
		checks.schedule = raw.schedule;
	}
	if (raw.room !== undefined) {
		if (raw.room !== "ready" && raw.room !== "deferred" && raw.room !== "blocked") throw new Error("invalid background run readiness room check");
		checks.room = raw.room;
	}
	if (raw.modelPolicy !== undefined) {
		if (raw.modelPolicy !== "ready" && raw.modelPolicy !== "blocked" && raw.modelPolicy !== "not_applicable") throw new Error("invalid background run readiness model policy check");
		checks.modelPolicy = raw.modelPolicy;
	}
	if (raw.runtimeModel !== undefined) {
		if (raw.runtimeModel !== "ready" && raw.runtimeModel !== "model_not_found" && raw.runtimeModel !== "provider_not_connected" && raw.runtimeModel !== "not_checked") throw new Error("invalid background run readiness runtime model check");
		checks.runtimeModel = raw.runtimeModel;
	}
	return checks;
}

function normalizeReadiness(value: unknown): BackgroundRunReadiness {
	if (!value || typeof value !== "object") throw new Error("invalid background run readiness");
	const raw = value as Partial<BackgroundRunReadiness>;
	return {
		checkedAt: requireIsoDateString(raw.checkedAt, "readiness checkedAt"),
		...(optionalIsoDateString(raw.expiresAt, "readiness expiresAt") ? { expiresAt: optionalIsoDateString(raw.expiresAt, "readiness expiresAt") } : {}),
		result: validateReadinessResult(raw.result),
		reason: requireNonEmptyString(raw.reason, "readiness reason", MAX_REASON_LENGTH),
		...(optionalString(raw.message, "readiness message", MAX_MESSAGE_LENGTH) ? { message: optionalString(raw.message, "readiness message", MAX_MESSAGE_LENGTH) } : {}),
		...(optionalString(raw.workerId, "readiness worker id", MAX_WORKER_ID_LENGTH) ? { workerId: optionalString(raw.workerId, "readiness worker id", MAX_WORKER_ID_LENGTH) } : {}),
		...(raw.target !== undefined ? { target: normalizeTarget(raw.target) } : {}),
		...(raw.model !== undefined ? { model: normalizeModel(raw.model) } : {}),
		...(raw.checks !== undefined ? { checks: normalizeReadinessChecks(raw.checks) } : {}),
	};
}

function normalizeTarget(value: unknown): BackgroundRunTarget {
	if (!value || typeof value !== "object") throw new Error("invalid background run target");
	const raw = value as Partial<BackgroundRunTarget>;
	if (raw.kind !== "resume-thread" && raw.kind !== "fresh-thread" && raw.kind !== "no-room-mutation" && raw.kind !== "none") throw new Error("invalid background run target kind");
	const target: BackgroundRunTarget = { kind: raw.kind };
	if (raw.roomId !== undefined) target.roomId = validateSafeId(raw.roomId, "target room id");
	if (raw.threadId !== undefined) target.threadId = validateSafeId(raw.threadId, "target thread id", THREAD_ID_PATTERN);
	if (raw.model !== undefined) target.model = normalizeModel(raw.model);
	if (raw.modelPolicyKey !== undefined) target.modelPolicyKey = requireNonEmptyString(raw.modelPolicyKey, "model policy key", 120);
	return target;
}

function normalizeArtifacts(value: unknown): BackgroundRunArtifacts {
	if (!value || typeof value !== "object") throw new Error("invalid background run artifacts");
	const raw = value as Partial<BackgroundRunArtifacts>;
	const artifacts: BackgroundRunArtifacts = {};
	const inputRelPath = optionalRelPath(raw.inputRelPath, "input artifact path");
	const outputRelPath = optionalRelPath(raw.outputRelPath, "output artifact path");
	const eventRelPath = optionalRelPath(raw.eventRelPath, "event artifact path");
	if (inputRelPath) artifacts.inputRelPath = inputRelPath;
	if (outputRelPath) artifacts.outputRelPath = outputRelPath;
	if (eventRelPath) artifacts.eventRelPath = eventRelPath;
	return artifacts;
}

function optionalRelPath(value: unknown, label: string): string | undefined {
	const relPath = optionalString(value, label, MAX_REL_PATH_LENGTH);
	if (!relPath) return undefined;
	if (path.isAbsolute(relPath) || relPath.split(/[\\/]+/).includes("..")) throw new Error(`invalid background run ${label}`);
	return relPath;
}

function normalizeWarnings(value: unknown): string[] {
	if (value === undefined || value === null) return [];
	if (!Array.isArray(value)) throw new Error("invalid background run warnings");
	return value.map((warning) => requireNonEmptyString(warning, "warning", MAX_MESSAGE_LENGTH));
}

/** Only for the page's words and the second try after a limit: one that doesn't read as such is left out, and the run stays. */
function normalizeAiFailure(value: unknown): RunAiFailure | undefined {
	const raw = value as Partial<Record<keyof RunAiFailure, unknown>> | null | undefined;
	const word = (one: unknown): one is string => typeof one === "string" && one.length > 0 && one.length <= MAX_MESSAGE_LENGTH;
	if (!raw || typeof raw !== "object" || !word(raw.cause) || !word(raw.provider) || !word(raw.model) || !word(raw.said)) return undefined;
	const way = raw.quotaWay as RunAiFailure["quotaWay"] | undefined;
	return { cause: raw.cause as RunAiFailure["cause"], provider: raw.provider, model: raw.model, said: raw.said, ...(word(raw.label) ? { label: raw.label } : {}), ...(raw.underWay === true ? { underWay: true as const } : {}), ...(way && typeof way === "object" && word(way.kind) ? { quotaWay: way } : {}), ...(word(raw.key) ? { key: raw.key as RunAiFailure["key"] } : {}) };
}

function normalizeError(value: unknown): NonNullable<BackgroundRunRecord["error"]> {
	if (!value || typeof value !== "object") throw new Error("invalid background run error");
	const raw = value as { code?: unknown; message?: unknown; ai?: unknown };
	const ai = normalizeAiFailure(raw.ai);
	return {
		code: requireNonEmptyString(raw.code, "error code", 120),
		message: requireNonEmptyString(raw.message, "error message", MAX_MESSAGE_LENGTH),
		...(ai ? { ai } : {}),
	};
}

function normalizeRecord(value: unknown): BackgroundRunRecord {
	if (!value || typeof value !== "object") throw new Error("invalid background run record");
	const raw = value as Partial<BackgroundRunRecord>;
	if (raw.version !== STORE_VERSION) throw new Error("unsupported background run record version");
	return {
		version: STORE_VERSION,
		runId: validateBackgroundRunId(raw.runId),
		kind: validateKind(raw.kind),
		scope: normalizeScope(raw.scope),
		source: normalizeSource(raw.source),
		status: validateStatus(raw.status),
		...(optionalString(raw.reason, "reason", MAX_REASON_LENGTH) ? { reason: optionalString(raw.reason, "reason", MAX_REASON_LENGTH) } : {}),
		...(optionalString(raw.message, "message", MAX_MESSAGE_LENGTH) ? { message: optionalString(raw.message, "message", MAX_MESSAGE_LENGTH) } : {}),
		createdAt: requireIsoDateString(raw.createdAt, "createdAt"),
		updatedAt: requireIsoDateString(raw.updatedAt, "updatedAt"),
		...(optionalIsoDateString(raw.queuedAt, "queuedAt") ? { queuedAt: optionalIsoDateString(raw.queuedAt, "queuedAt") } : {}),
		...(optionalIsoDateString(raw.startedAt, "startedAt") ? { startedAt: optionalIsoDateString(raw.startedAt, "startedAt") } : {}),
		...(optionalIsoDateString(raw.finishedAt, "finishedAt") ? { finishedAt: optionalIsoDateString(raw.finishedAt, "finishedAt") } : {}),
		attempts: normalizeAttempts(raw.attempts),
		...(raw.revision !== undefined ? { revision: normalizeRevision(raw.revision) } : {}),
		...(raw.lease !== undefined ? { lease: normalizeLease(raw.lease) } : {}),
		...(raw.readiness !== undefined ? { readiness: normalizeReadiness(raw.readiness) } : {}),
		...(raw.target !== undefined ? { target: normalizeTarget(raw.target) } : {}),
		...(raw.artifacts !== undefined ? { artifacts: normalizeArtifacts(raw.artifacts) } : {}),
		warnings: normalizeWarnings(raw.warnings),
		...(raw.error !== undefined ? { error: normalizeError(raw.error) } : {}),
	};
}

function normalizeSource(value: unknown): BackgroundRunRecord["source"] {
	if (!value || typeof value !== "object") throw new Error("invalid background run source");
	const raw = value as BackgroundRunRecord["source"];
	const schedulerJobId = normalizeSchedulerJobId(raw.schedulerJobId);
	return {
		...(schedulerJobId ? { schedulerJobId } : {}),
		trigger: validateTrigger(raw.trigger),
		...(optionalIsoDateString(raw.dueAt, "dueAt") ? { dueAt: optionalIsoDateString(raw.dueAt, "dueAt") } : {}),
	};
}

function normalizeSchedulerJobId(value: unknown): string | undefined {
	return optionalString(value, "scheduler job id", 120);
}

function normalizeAttempts(value: unknown): number {
	const attempts = Number(value ?? 0);
	if (!Number.isSafeInteger(attempts) || attempts < 0) throw new Error("invalid background run attempts");
	return attempts;
}

function normalizeRevision(value: unknown): number {
	const revision = Number(value ?? 0);
	if (!Number.isSafeInteger(revision) || revision < 0) throw new Error("invalid background run revision");
	return revision;
}

function nextRevision(record: BackgroundRunRecord): number {
	return normalizeRevision(record.revision) + 1;
}

function normalizeLeaseMs(value: unknown): number {
	if (value === undefined || value === null) return DEFAULT_LEASE_MS;
	const leaseMs = Number(value);
	if (!Number.isSafeInteger(leaseMs) || leaseMs < MIN_LEASE_MS || leaseMs > MAX_LEASE_MS) throw new Error("invalid background run lease duration");
	return leaseMs;
}

function normalizeLeaseToken(value: unknown): string {
	return requireNonEmptyString(value, "lease token", MAX_LEASE_TOKEN_LENGTH);
}

function normalizeWorkerId(value: unknown): string {
	return requireNonEmptyString(value, "lease worker id", MAX_WORKER_ID_LENGTH);
}

function createRecord(input: CreateBackgroundRunInput): BackgroundRunRecord {
	const now = normalizeNow(input.now).toISOString();
	const status = validateStatus(input.status ?? "queued");
	const record: BackgroundRunRecord = {
		version: STORE_VERSION,
		runId: input.runId === undefined ? generateBackgroundRunId() : validateBackgroundRunId(input.runId),
		kind: validateKind(input.kind),
		scope: normalizeScope(input.scope),
		source: normalizeSource(input.source),
		status,
		...(optionalString(input.reason, "reason", MAX_REASON_LENGTH) ? { reason: optionalString(input.reason, "reason", MAX_REASON_LENGTH) } : {}),
		...(optionalString(input.message, "message", MAX_MESSAGE_LENGTH) ? { message: optionalString(input.message, "message", MAX_MESSAGE_LENGTH) } : {}),
		createdAt: now,
		updatedAt: now,
		...(status === "queued" ? { queuedAt: now } : {}),
		attempts: 0,
		revision: 1,
		...(input.target !== undefined ? { target: normalizeTarget(input.target) } : {}),
		...(input.artifacts !== undefined ? { artifacts: normalizeArtifacts(input.artifacts) } : {}),
		warnings: normalizeWarnings(input.warnings),
		...(input.error !== undefined ? { error: normalizeError(input.error) } : {}),
	};
	return normalizeRecord(record);
}

/**
 * The id of the run one due time of a task gets. Always the same one: two copies of the app on one data folder, an older
 * one left running beside a new one say, look for what is due at the same moment, and only one of them can make it.
 */
export function backgroundRunIdOfDueTime(roomId: string, schedulerJobId: string, dueAt: string, secondTry = false): string {
	return `bg_${crypto.createHash("sha256").update(JSON.stringify([roomId, schedulerJobId, normalizeIsoDateString(dueAt, "dueAt"), ...(secondTry ? ["again"] : [])])).digest("hex").slice(0, 32)}`;
}

/** A run with this id is there already, or is being made this moment by another copy of the app. */
export class BackgroundRunTakenError extends Error {
	constructor(readonly runId: string) {
		super(`background run already exists: ${runId}`);
	}
}

export function createBackgroundRun(input: CreateBackgroundRunInput): BackgroundRunRecord {
	const record = createRecord(input);
	const file = backgroundRunRecordPath(record.runId);
	if (fs.existsSync(file)) throw new BackgroundRunTakenError(record.runId);
	fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
	// Looked for once more and written under the run's lock, which holds between processes too.
	return underMutationLock(record.runId, () => {
		if (fs.existsSync(file)) throw new BackgroundRunTakenError(record.runId);
		atomicWriteJson(file, record);
		return record;
	}, () => new BackgroundRunTakenError(record.runId));
}

export function readBackgroundRun(runIdRaw: unknown): BackgroundRunRecord {
	const runId = validateBackgroundRunId(runIdRaw);
	const value = readJsonFile(backgroundRunRecordPath(runId));
	if (value === null) throw new Error(`background run not found: ${runId}`);
	const record = normalizeRecord(value);
	if (record.runId !== runId) throw new Error("background run id mismatch");
	return record;
}

export function updateBackgroundRun(runIdRaw: unknown, patch: UpdateBackgroundRunInput): BackgroundRunRecord {
	const existing = readBackgroundRun(runIdRaw);
	const updatedAt = normalizeNow(patch.now).toISOString();
	const updated: BackgroundRunRecord = {
		...existing,
		...(patch.status !== undefined ? { status: validateStatus(patch.status) } : {}),
		...(patch.reason !== undefined ? { reason: optionalString(patch.reason, "reason", MAX_REASON_LENGTH) } : {}),
		...(patch.message !== undefined ? { message: optionalString(patch.message, "message", MAX_MESSAGE_LENGTH) } : {}),
		...(patch.startedAt !== undefined ? { startedAt: optionalIsoDateString(patch.startedAt, "startedAt") } : {}),
		...(patch.finishedAt !== undefined ? { finishedAt: optionalIsoDateString(patch.finishedAt, "finishedAt") } : {}),
		...(patch.attempts !== undefined ? { attempts: normalizeAttempts(patch.attempts) } : {}),
		revision: nextRevision(existing),
		...(patch.target !== undefined ? { target: patch.target === null ? undefined : normalizeTarget(patch.target) } : {}),
		...(patch.artifacts !== undefined ? { artifacts: patch.artifacts === null ? undefined : normalizeArtifacts(patch.artifacts) } : {}),
		...(patch.warnings !== undefined ? { warnings: normalizeWarnings(patch.warnings) } : {}),
		...(patch.error !== undefined ? { error: patch.error === null ? undefined : normalizeError(patch.error) } : {}),
		updatedAt,
	};
	const normalized = normalizeRecord(removeUndefinedOptionalFields(updated));
	atomicWriteJson(backgroundRunRecordPath(normalized.runId), normalized);
	return normalized;
}

export function updateBackgroundRunStatus(runId: unknown, status: BackgroundRunStatus, patch: Omit<UpdateBackgroundRunInput, "status"> = {}): BackgroundRunRecord {
	return updateBackgroundRun(runId, { ...patch, status });
}

export function claimBackgroundRunLease(input: ClaimBackgroundRunLeaseInput): BackgroundRunRecord | null {
	const runId = validateBackgroundRunId(input.runId);
	const workerId = normalizeWorkerId(input.workerId);
	const token = input.token === undefined ? generateBackgroundRunLeaseToken() : normalizeLeaseToken(input.token);
	const now = normalizeNow(input.now);
	const nowIso = now.toISOString();
	const leaseMs = normalizeLeaseMs(input.leaseMs);
	return withBackgroundRunMutationLock(runId, () => {
		const existing = readBackgroundRun(runId);
		if (existing.status !== "queued" && existing.status !== "deferred") return null;
		if (existing.lease && isBackgroundRunLeaseActive(existing.lease, now)) return null;
		const updated = normalizeRecord(removeUndefinedOptionalFields({
			...existing,
			status: "running",
			reason: "claimed_for_readiness",
			message: undefined,
			updatedAt: nowIso,
			startedAt: nowIso,
			finishedAt: undefined,
			attempts: existing.attempts + 1,
			revision: nextRevision(existing),
			lease: {
				workerId,
				token,
				claimedAt: nowIso,
				expiresAt: new Date(now.getTime() + leaseMs).toISOString(),
			},
		}));
		atomicWriteJson(backgroundRunRecordPath(runId), updated);
		return updated;
	});
}

export function extendBackgroundRunLease(input: ExtendBackgroundRunLeaseInput): BackgroundRunRecord {
	const runId = validateBackgroundRunId(input.runId);
	const token = normalizeLeaseToken(input.token);
	const now = normalizeNow(input.now);
	const nowIso = now.toISOString();
	const leaseMs = normalizeLeaseMs(input.leaseMs);
	return withBackgroundRunMutationLock(runId, () => {
		const existing = readBackgroundRun(runId);
		assertMatchingLeaseToken(existing, token);
		const updated = normalizeRecord(removeUndefinedOptionalFields({
			...existing,
			updatedAt: nowIso,
			revision: nextRevision(existing),
			lease: {
				...existing.lease!,
				heartbeatAt: nowIso,
				expiresAt: new Date(now.getTime() + leaseMs).toISOString(),
			},
		}));
		atomicWriteJson(backgroundRunRecordPath(runId), updated);
		return updated;
	});
}

export function updateClaimedBackgroundRunStatus(input: UpdateClaimedBackgroundRunStatusInput): BackgroundRunRecord {
	const runId = validateBackgroundRunId(input.runId);
	const token = normalizeLeaseToken(input.token);
	const nowIso = normalizeNow(input.now).toISOString();
	return withBackgroundRunMutationLock(runId, () => {
		const existing = readBackgroundRun(runId);
		assertMatchingLeaseToken(existing, token);
		const status = validateStatus(input.status);
		const clearLease = input.clearLease !== false;
		const updated = normalizeRecord(removeUndefinedOptionalFields({
			...existing,
			status,
			...(input.reason !== undefined ? { reason: optionalString(input.reason, "reason", MAX_REASON_LENGTH) } : {}),
			...(input.message !== undefined ? { message: optionalString(input.message, "message", MAX_MESSAGE_LENGTH) } : {}),
			...(input.startedAt !== undefined ? { startedAt: optionalIsoDateString(input.startedAt, "startedAt") } : {}),
			...(input.finishedAt !== undefined ? { finishedAt: optionalIsoDateString(input.finishedAt, "finishedAt") } : {}),
			...(input.target !== undefined ? { target: input.target === null ? undefined : normalizeTarget(input.target) } : {}),
			...(input.artifacts !== undefined ? { artifacts: input.artifacts === null ? undefined : normalizeArtifacts(input.artifacts) } : {}),
			...(input.warnings !== undefined ? { warnings: normalizeWarnings(input.warnings) } : {}),
			...(input.error !== undefined ? { error: input.error === null ? undefined : normalizeError(input.error) } : {}),
			...(input.readiness !== undefined ? { readiness: input.readiness === null ? undefined : normalizeReadiness(input.readiness) } : {}),
			...(status === "queued" ? { queuedAt: nowIso } : {}),
			...(isTerminalBackgroundRunStatus(status) && input.finishedAt === undefined ? { finishedAt: nowIso } : {}),
			updatedAt: nowIso,
			revision: nextRevision(existing),
			lease: clearLease ? undefined : existing.lease,
		}));
		atomicWriteJson(backgroundRunRecordPath(runId), updated);
		return updated;
	});
}

export function recoverExpiredBackgroundRunLeases(input: RecoverExpiredBackgroundRunLeasesInput = {}): BackgroundRunRecord[] {
	const now = normalizeNow(input.now);
	const nowIso = now.toISOString();
	const limit = normalizeListLimit(input.limit);
	const scope = input.scope ? normalizeScope(input.scope) : undefined;
	const candidates = readAllBackgroundRuns()
		.filter((record) => record.status === "running")
		.filter((record) => !!record.lease && !isBackgroundRunLeaseActive(record.lease, now))
		.filter((record) => !input.stillRuns?.(record.runId))
		.filter((record) => !input.kind || record.kind === input.kind)
		.filter((record) => !scope || scopesEqual(record.scope, scope))
		.sort((a, b) => (a.lease?.expiresAt ?? a.updatedAt).localeCompare(b.lease?.expiresAt ?? b.updatedAt))
		.slice(0, limit);
	const recovered: BackgroundRunRecord[] = [];
	for (const candidate of candidates) {
		// One unrecoverable run must not abort the whole pass — this runs at the top of every
		// scheduler tick, so a throw here would silently halt scheduled prompts in ALL rooms.
		let updated: BackgroundRunRecord | null = null;
		try {
			updated = recoverExpiredBackgroundRunLease(candidate.runId, now, nowIso, input.endInsteadOfRetry);
		} catch (error) {
			console.warn(`Failed to recover expired background run lease: ${candidate.runId}`, error);
		}
		if (updated) recovered.push(updated);
	}
	return recovered;
}

function recoverExpiredBackgroundRunLease(runId: string, now: Date, nowIso: string, endInsteadOfRetry: RecoverExpiredBackgroundRunLeasesInput["endInsteadOfRetry"]): BackgroundRunRecord | null {
	return withBackgroundRunMutationLock(runId, () => {
		const existing = readBackgroundRun(runId);
		if (existing.status !== "running" || !existing.lease || isBackgroundRunLeaseActive(existing.lease, now)) return null;
		const ending = endInsteadOfRetry?.(existing) ?? null;
		if (ending) {
			const ended = normalizeRecord(removeUndefinedOptionalFields({ ...existing, status: "cancelled", reason: ending.reason, message: ending.message, finishedAt: nowIso, updatedAt: nowIso, revision: nextRevision(existing), lease: undefined }));
			atomicWriteJson(backgroundRunRecordPath(runId), ended);
			return ended;
		}
		const message = "Background run lease expired before completion; it will be rechecked before execution.";
		const record = normalizeRecord(removeUndefinedOptionalFields({
			...existing,
			status: "deferred",
			reason: "lease_expired",
			message,
			updatedAt: nowIso,
			revision: nextRevision(existing),
			lease: undefined,
			readiness: {
				checkedAt: nowIso,
				result: "deferred",
				reason: "lease_expired",
				message,
			},
		}));
		atomicWriteJson(backgroundRunRecordPath(runId), record);
		return record;
	});
}

// Blocked runs are otherwise terminal: the claimable listing skips them and the due scan sees the
// occurrence as already handled, so a transient condition (provider offline, model missing) would
// silently kill the occurrence, fatal for one-shot schedules. Reasons here are the ones expected
// to clear without touching the schedule; missing/archived rooms and missing/disabled schedules
// need a human and stay terminal. A run that met the empty conversation Remember or Forget
// prepared comes back only as the newest run of its task, and only while that conversation is
// still the room's (see reviveTransientlyBlockedBackgroundRuns).
const PREPARED_CONVERSATION_BLOCK = "prepared_runtime_boundary";
const TRANSIENTLY_BLOCKED_REASONS = new Set([
	"provider_not_connected",
	"model_not_found",
	"model_policy_unavailable",
	"schedule_store_unreadable",
	"room_error",
	// The monthly limit is reached: the run goes, late, once it is raised or the month turns.
	SPENDING_LIMIT_CODE,
	// The empty conversation Remember or Forget prepared: the run goes, late, once the person has started it.
	PREPARED_CONVERSATION_BLOCK,
]);
/** Blocked by what is expected to clear: the run comes back by itself. */
export const blockedForNow = (record: Pick<BackgroundRunRecord, "status" | "reason">): boolean => record.status === "blocked" && TRANSIENTLY_BLOCKED_REASONS.has(record.reason ?? "");
// Floor between revive attempts so a run that immediately re-blocks is not readiness-checked on
// every tick, only about once per backoff window.
const TRANSIENT_BLOCK_REVIVE_BACKOFF_MS = 60 * 1000;

export interface ReviveTransientlyBlockedBackgroundRunsInput extends RecoverExpiredBackgroundRunLeasesInput {
	/** Whether a run blocked on a prepared conversation met the one its room has now (null: cannot tell yet); without it such a run stays blocked. */
	metCurrentConversation?: (record: BackgroundRunRecord) => boolean | null;
}

/**
 * A run that will not come back. A later run of its task took its place: a queued or waiting run, or one blocked
 * on a prepared conversation. Or, for a blocked one, that conversation ended, or (a run blocked before the update)
 * no conversation was recorded to wait for.
 */
export const SUPERSEDED_BY_LATER_RUN = "superseded_by_later_run";
export const PREPARED_CONVERSATION_ENDED = "prepared_conversation_ended";
export const PREPARED_CONVERSATION_NOT_RECORDED = "prepared_conversation_not_recorded";

/** The task a run belongs to: one schedule job in one place. */
function runTaskKey(record: BackgroundRunRecord): string {
	return JSON.stringify([record.kind, record.scope, record.source.schedulerJobId ?? record.runId]);
}

function runDueAt(record: BackgroundRunRecord): string {
	return record.source.dueAt ? normalizeIsoDateString(record.source.dueAt, "dueAt") : record.createdAt;
}

function newestDueByTask(records: BackgroundRunRecord[]): Map<string, string> {
	const newestDue = new Map<string, string>();
	for (const record of records) {
		const key = runTaskKey(record);
		const due = runDueAt(record);
		if (!newestDue.has(key) || due > newestDue.get(key)!) newestDue.set(key, due);
	}
	return newestDue;
}

/**
 * A run's record when it reads whole and is this run's; null when it is lost or damaged, and damagedRunHead names the
 * run in its place. The due scan and a room's delete both read whose a run is through it. A read the disk refuses throws.
 */
export function wholeBackgroundRunRecord(runId: string): BackgroundRunRecord | null {
	const text = readRecordText(backgroundRunRecordPath(runId));
	try {
		const record = text === null ? null : normalizeRecord(JSON.parse(text));
		return record?.runId === runId ? record : null;
	} catch {
		// Half a file, or no run record at all.
		return null;
	}
}

/**
 * The runs that are over, as read before. Their number only grows, by thousands a year, and the scheduler asks for all
 * of them several times a minute, so none is read twice. Only this module writes a record, which drops it here; a file
 * from the last day is still looked at, as somebody may have put it there by hand.
 */
const finishedRuns = new Map<string, { size: number; mtimeMs: number; record: BackgroundRunRecord }>();
let finishedRunsIn = "";
const FILE_SETTLED_MS = 24 * 60 * 60 * 1000;

/** Everybody gets the same one, so nobody may change it. */
function frozen<T>(value: T): T {
	if (value && typeof value === "object") for (const each of Object.values(Object.freeze(value))) frozen(each);
	return value;
}

function knownBackgroundRunRecord(runsDir: string, runId: string): BackgroundRunRecord | null {
	const known = finishedRuns.get(runId);
	if (known && Date.now() - known.mtimeMs > FILE_SETTLED_MS) return known.record;
	const stat = fs.statSync(path.join(runsDir, runId, "run.json"), { throwIfNoEntry: false });
	if (known && known.size === stat?.size && known.mtimeMs === stat.mtimeMs) return known.record;
	finishedRuns.delete(runId);
	const record = wholeBackgroundRunRecord(runId);
	if (stat && record && isTerminalBackgroundRunStatus(record.status)) finishedRuns.set(runId, { size: stat.size, mtimeMs: stat.mtimeMs, record: frozen(record) });
	return record;
}

/** The damaged runs this process has named in the log. */
const damagedRunsNamed = new Set<string>();

/**
 * Every run's folder, with its record when that reads whole. A start that failed or was killed leaves a folder without
 * one; it is named in the log once, and never stops another run. A record the disk refuses to read still throws: it may
 * be the run a due time already had, and passed over, that task would run twice.
 */
function* backgroundRunFolders(): Generator<{ runId: string; record: BackgroundRunRecord | null }> {
	const runsDir = backgroundRunsDirectoryPath();
	const entries = readBackgroundRunDirectoryEntries();
	if (finishedRunsIn !== runsDir || finishedRuns.size > entries.length) finishedRuns.clear();
	finishedRunsIn = runsDir;
	for (const entry of entries) {
		if (!entry.isDirectory() || !isValidBackgroundRunId(entry.name)) continue;
		const record = knownBackgroundRunRecord(runsDir, entry.name);
		if (!record && !damagedRunsNamed.has(entry.name)) {
			damagedRunsNamed.add(entry.name);
			console.warn(`Skipped a background run with a missing or damaged record: ${entry.name}`);
		}
		yield { runId: entry.name, record };
	}
}

/** Beside a run's record, what identifies its occurrence once a Forget erased its prompt: room, task and due time, no words. */
const KEPT_OCCURRENCE_FILE = "occurrence.json";

/** The files that say whose a run is when its record is lost or damaged (damagedRunHead): a delete takes them last. */
export const RUN_FILES_NAMING_ITS_ROOM: readonly string[] = ["input.md", KEPT_OCCURRENCE_FILE];

type KeptOccurrence = { roomId: string; scheduleId: string; dueAt: string };

/**
 * What a Forget does with a scheduled run's prompt once keepScheduledRunOccurrence ran: erase it, or leave it, cut down
 * to its head (no words). `kept` false: the occurrence is saved nowhere yet, and the next start tries again.
 */
export type ForgottenRunPrompt = { prompt: "erase" | "cut-to-head"; kept: boolean };

/** The head of a prompt inputArtifactMarkdown wrote, up to and with its closing line; null when there is none. */
function promptHead(prompt: string | null): string | null {
	if (!prompt?.startsWith("---\n")) return null;
	const end = prompt.indexOf("\n---\n", 3);
	return end < 0 ? null : prompt.slice(0, end + 5);
}

/**
 * Keeps a scheduled run's occurrence (room, task, due time) beside its record before a Forget erases its prompt, whose
 * head is how a run with a lost record is still found (damagedRunHead): a task that ran never runs again. When the record
 * does not name it, or it cannot be saved, the prompt is cut down to its head in place instead, which names it and needs
 * no new room on the disk. The words go whatever fails.
 */
export function keepScheduledRunOccurrence(runId: string): ForgottenRunPrompt {
	const runDir = path.dirname(backgroundRunRecordPath(runId));
	const promptFile = path.join(runDir, "input.md");
	let occurrence: KeptOccurrence | null = null;
	try {
		const record = wholeBackgroundRunRecord(runId);
		if (record && record.kind !== "scheduled-prompt") return { prompt: "erase", kept: true };
		if (record?.scope.kind === "persistent-room" && record.source.schedulerJobId && record.source.dueAt) {
			occurrence = { roomId: record.scope.roomId, scheduleId: record.source.schedulerJobId, dueAt: normalizeIsoDateString(record.source.dueAt, "dueAt") };
		}
	} catch {
		// A record that does not read: the prompt's head is what names the occurrence.
	}
	if (occurrence) {
		try {
			atomicWriteJson(path.join(runDir, KEPT_OCCURRENCE_FILE), occurrence);
			return { prompt: "erase", kept: true };
		} catch {}
	}
	let head: string | null = null;
	try {
		// Written private and writable (inputArtifactMarkdown): a mode changed since does not stop its own server cutting it.
		if (fs.existsSync(promptFile)) fs.chmodSync(promptFile, 0o600);
		head = promptHead(fs.readFileSync(promptFile, "utf-8"));
	} catch {}
	if (head !== null) {
		try {
			fs.truncateSync(promptFile, Buffer.byteLength(head));
			return { prompt: "cut-to-head", kept: true };
		} catch {}
	}
	// Saved nowhere: only a record that still names the occurrence lets the next start try again.
	return { prompt: "erase", kept: !occurrence };
}

/**
 * What identifies the occurrence of a run with a lost record: the head of the prompt it kept just before sending it
 * (inputArtifactMarkdown in scheduled-prompt-background-artifacts.ts writes it), or, once a Forget erased that, what
 * keepScheduledRunOccurrence kept.
 */
export function damagedRunHead(runId: string): { roomId?: unknown; scheduleId?: unknown; dueAt?: unknown } | null {
	const runDir = path.join(backgroundRunsDirectoryPath(), runId);
	const prompt = readRecordText(path.join(runDir, "input.md"));
	const kept = prompt === null ? readRecordText(path.join(runDir, KEPT_OCCURRENCE_FILE)) : null;
	try {
		if (prompt !== null) return parseFrontmatter(prompt).frontmatter;
		return kept === null ? null : JSON.parse(kept);
	} catch {
		return null;
	}
}

function readAllBackgroundRuns(): BackgroundRunRecord[] {
	return [...backgroundRunFolders()].flatMap(({ record }) => record ?? []);
}

function isPendingBackgroundRun(record: BackgroundRunRecord, now: Date): boolean {
	return (record.status === "queued" || record.status === "deferred") && (!record.lease || !isBackgroundRunLeaseActive(record.lease, now));
}

/**
 * Only a task's newest queued or waiting run among `runs` runs: each older one ends cancelled, superseded, unless
 * `keep` holds it. A room held through several due times runs its task once when it is free, not once per due time.
 */
function supersedeOlderPendingBackgroundRuns(input: { runs: BackgroundRunRecord[]; now?: Date; keep?: (record: BackgroundRunRecord) => boolean }): BackgroundRunRecord[] {
	const now = normalizeNow(input.now);
	const nowIso = now.toISOString();
	const pending = input.runs.filter((record) => isPendingBackgroundRun(record, now));
	const newestDue = newestDueByTask(pending);
	const superseded: BackgroundRunRecord[] = [];
	for (const candidate of pending) {
		if (runDueAt(candidate) === newestDue.get(runTaskKey(candidate)) || input.keep?.(candidate)) continue;
		try {
			const ended = withBackgroundRunMutationLock(candidate.runId, () => {
				const existing = readBackgroundRun(candidate.runId);
				if (!isPendingBackgroundRun(existing, now)) return null;
				const record = normalizeRecord(removeUndefinedOptionalFields({
					...existing,
					status: "cancelled",
					reason: SUPERSEDED_BY_LATER_RUN,
					message: "A later run of this task took its place.",
					finishedAt: nowIso,
					updatedAt: nowIso,
					revision: nextRevision(existing),
					lease: undefined,
				}));
				atomicWriteJson(backgroundRunRecordPath(candidate.runId), record);
				return record;
			});
			if (ended) superseded.push(ended);
		} catch (error) {
			// One run that cannot be ended must not stop the tick for every room.
			console.warn(`Failed to supersede background run: ${candidate.runId}`, error);
		}
	}
	return superseded;
}

export function reviveTransientlyBlockedBackgroundRuns(input: ReviveTransientlyBlockedBackgroundRunsInput = {}): BackgroundRunRecord[] {
	const now = normalizeNow(input.now);
	const nowIso = now.toISOString();
	const limit = normalizeListLimit(input.limit);
	const scope = input.scope ? normalizeScope(input.scope) : undefined;
	const records = readAllBackgroundRuns();
	// A blocked run comes back once per task: the newest of its task. Days without a sign-in or over the monthly limit
	// leave one for each time it was due, and each would cost a run and bring an old report. One that met the prepared
	// conversation comes back only while that conversation is still the room's.
	let newestDue: Map<string, string> | undefined;
	/** Null when it comes back, the final reason when it never will, "" when that cannot be told yet. */
	const endsAs = (record: BackgroundRunRecord): string | null => {
		newestDue ??= newestDueByTask(records);
		if (runDueAt(record) !== newestDue.get(runTaskKey(record))) return SUPERSEDED_BY_LATER_RUN;
		if (record.reason !== PREPARED_CONVERSATION_BLOCK) return null;
		const met = input.metCurrentConversation?.(record) ?? null;
		if (met === null) return "";
		return met ? null : record.target?.threadId ? PREPARED_CONVERSATION_ENDED : PREPARED_CONVERSATION_NOT_RECORDED;
	};
	const candidates = records
		.filter((record) => record.status === "blocked")
		.filter((record) => !!record.reason && TRANSIENTLY_BLOCKED_REASONS.has(record.reason))
		.filter((record) => now.getTime() - new Date(record.updatedAt).getTime() >= TRANSIENT_BLOCK_REVIVE_BACKOFF_MS)
		.filter((record) => !record.lease || !isBackgroundRunLeaseActive(record.lease, now))
		.filter((record) => !input.kind || record.kind === input.kind)
		.filter((record) => !scope || scopesEqual(record.scope, scope))
		.sort((a, b) => a.updatedAt.localeCompare(b.updatedAt));
	const revived: BackgroundRunRecord[] = [];
	for (const candidate of candidates) {
		const ending = endsAs(candidate);
		// Ending one costs nothing, so only those that come back count.
		if (!ending && revived.length >= limit) continue;
		// Cannot tell yet: left as it is for a later pass.
		if (ending === "") continue;
		let updated: BackgroundRunRecord | null = null;
		try {
			updated = withBackgroundRunMutationLock(candidate.runId, () => {
				const existing = readBackgroundRun(candidate.runId);
				if (existing.status !== "blocked" || !existing.reason || !TRANSIENTLY_BLOCKED_REASONS.has(existing.reason)) return null;
				if (existing.lease && isBackgroundRunLeaseActive(existing.lease, now)) return null;
				if (ending) {
					const ended = normalizeRecord(removeUndefinedOptionalFields({
						...existing,
						reason: ending,
						updatedAt: nowIso,
						revision: nextRevision(existing),
						lease: undefined,
						readiness: { checkedAt: nowIso, result: "blocked", reason: ending, message: existing.message ?? ending },
					}));
					atomicWriteJson(backgroundRunRecordPath(candidate.runId), ended);
					return null;
				}
				const message = "Background run was blocked by a transient condition; it will be rechecked before execution.";
				const record = normalizeRecord(removeUndefinedOptionalFields({
					...existing,
					status: "deferred",
					reason: "transient_block_revived",
					message,
					updatedAt: nowIso,
					revision: nextRevision(existing),
					lease: undefined,
					// The condition being rechecked: the pane keeps saying what the run waits for.
					readiness: {
						checkedAt: nowIso,
						result: "deferred",
						reason: existing.reason,
						message,
					},
				}));
				atomicWriteJson(backgroundRunRecordPath(candidate.runId), record);
				return record;
			});
		} catch (error) {
			console.warn(`Failed to revive transiently blocked background run: ${candidate.runId}`, error);
		}
		if (updated) revived.push(updated);
	}
	return revived;
}

export function listClaimableScheduledPromptBackgroundRuns(options: ListClaimableScheduledPromptBackgroundRunsOptions = {}): BackgroundRunRecord[] {
	const limit = normalizeListLimit(options.limit);
	const scope = options.scope ? normalizeScope(options.scope) : undefined;
	const schedulerJobId = normalizeSchedulerJobId(options.schedulerJobId);
	return claimableScheduledPromptRuns(normalizeNow(options.now))
		.filter((record) => !scope || scopesEqual(record.scope, scope))
		.filter((record) => !schedulerJobId || record.source.schedulerJobId === schedulerJobId)
		.slice(0, limit);
}

/**
 * The waiting runs a scheduler tick tries, oldest first: each task's newest, the older ones ending superseded
 * unless `keep` holds them. Never capped, since superseding over the whole read leaves about one run per task.
 */
export function claimableNewestScheduledPromptRuns(input: { now?: Date; keep?: (record: BackgroundRunRecord) => boolean } = {}): BackgroundRunRecord[] {
	const now = normalizeNow(input.now);
	const runs = claimableScheduledPromptRuns(now);
	const superseded = new Set(supersedeOlderPendingBackgroundRuns({ runs, now, keep: input.keep }).map((record) => record.runId));
	return runs.filter((record) => !superseded.has(record.runId));
}

function claimableScheduledPromptRuns(now: Date): BackgroundRunRecord[] {
	return readAllBackgroundRuns()
		.filter((record) => record.kind === "scheduled-prompt")
		.filter((record) => isPendingBackgroundRun(record, now))
		.sort(compareClaimableScheduledPromptRunsOldestFirst);
}

export function listBackgroundRuns(options: ListBackgroundRunsOptions = {}): BackgroundRunRecord[] {
	return listBackgroundRunsWithNewestPerSchedule(options).runs;
}

/** ISO times compare as they are written: localeCompare takes ten times as long, which years of runs make felt. */
const laterFirst = (a: string, b: string): number => (a < b ? 1 : a > b ? -1 : 0);

/** A listing, and each schedule job's newest run among all the runs it matched, however far past the limit that run sits. */
export function listBackgroundRunsWithNewestPerSchedule(options: ListBackgroundRunsOptions = {}): { runs: BackgroundRunRecord[]; newestPerSchedule: BackgroundRunRecord[] } {
	const limit = normalizeListLimit(options.limit);
	const scope = options.scope ? normalizeScope(options.scope) : undefined;
	const schedulerJobId = normalizeSchedulerJobId(options.schedulerJobId);
	const records = readAllBackgroundRuns()
		.filter((record) => !options.kind || record.kind === options.kind)
		.filter((record) => !options.status || record.status === options.status)
		.filter((record) => !scope || scopesEqual(record.scope, scope))
		.filter((record) => !schedulerJobId || record.source.schedulerJobId === schedulerJobId)
		// Runs made in one pass share a time: the later due time is the newer run.
		.sort((a, b) => laterFirst(a.createdAt, b.createdAt) || laterFirst(a.source.dueAt ?? "", b.source.dueAt ?? ""));
	const newestPerSchedule = new Map<string, BackgroundRunRecord>();
	for (const record of records) {
		const jobId = record.source.schedulerJobId;
		if (jobId && !newestPerSchedule.has(jobId)) newestPerSchedule.set(jobId, record);
	}
	return { runs: records.slice(0, limit), newestPerSchedule: [...newestPerSchedule.values()] };
}

/** When a run was for, else when it began. */
export const runMoment = (run: BackgroundRunRecord): number => Date.parse(run.source.dueAt ?? run.startedAt ?? run.createdAt);

/** Every run of the tasks for a time from `from` until `to`, the oldest first, however many came after it. */
export function scheduledRunsBetween(from: number, to: number): BackgroundRunRecord[] {
	return readAllBackgroundRuns().filter((run) => run.kind === "scheduled-prompt" && runMoment(run) >= from && runMoment(run) < to).sort((a, b) => runMoment(a) - runMoment(b));
}

export function findBackgroundRunByScheduledOccurrence(input: FindBackgroundRunByScheduledOccurrenceInput): Pick<BackgroundRunRecord, "runId"> | null {
	const scope = normalizeScope({ kind: "persistent-room", roomId: input.roomId });
	const roomId = validateSafeId(input.roomId, "room id");
	const schedulerJobId = normalizeSchedulerJobId(input.schedulerJobId);
	if (!schedulerJobId) throw new Error("scheduler job id is required");
	const dueAt = normalizeIsoDateString(input.dueAt, "dueAt");
	const isIt = (record: BackgroundRunRecord): boolean => record.kind === "scheduled-prompt" && record.source.schedulerJobId === schedulerJobId && scopesEqual(record.scope, scope)
		&& !!record.source.dueAt && normalizeIsoDateString(record.source.dueAt, "dueAt") === dueAt;
	// Asked for every task several times a minute, and its run is nearly always over: that one is looked for first, without
	// listing the whole folder.
	const runsDir = backgroundRunsDirectoryPath();
	if (finishedRunsIn === runsDir) for (const [runId, { record }] of finishedRuns) if (isIt(record) && fs.existsSync(path.join(runsDir, runId, "run.json"))) return record;
	for (const { runId, record } of backgroundRunFolders()) {
		if (!record) {
			const head = damagedRunHead(runId);
			if (head?.roomId === roomId && head.scheduleId === schedulerJobId && head.dueAt === dueAt) return { runId };
			continue;
		}
		if (isIt(record)) return record;
	}
	return null;
}

function withBackgroundRunMutationLock<T>(runIdRaw: unknown, action: () => T): T {
	const runId = validateBackgroundRunId(runIdRaw);
	if (!fs.existsSync(backgroundRunRecordPath(runId))) throw new Error(`background run not found: ${runId}`);
	return underMutationLock(runId, action);
}

/** `held`: what is thrown when someone else has the lock. */
function underMutationLock<T>(runId: string, action: () => T, held = () => new Error(`background run mutation lock is already held: ${runId}`)): T {
	const lockDir = path.join(path.dirname(backgroundRunRecordPath(runId)), MUTATION_LOCK_DIRNAME);
	let acquired = false;
	try {
		acquireBackgroundRunMutationLock(lockDir, held);
		acquired = true;
		return action();
	} finally {
		if (acquired) {
			try {
				fs.rmSync(lockDir, { recursive: true, force: true });
			} catch {
				// A stale mutation lock is safer than deleting an unexpected path; surface no cleanup noise here.
			}
		}
	}
}

/** Whether the lock's folder couldn't be made because someone has it. Windows says EPERM while the last one's is just being taken away. */
const isHeldNow = (error: unknown): boolean => ["EEXIST", ...(process.platform === "win32" ? ["EPERM"] : [])].includes((error as NodeJS.ErrnoException).code ?? "");

function acquireBackgroundRunMutationLock(lockDir: string, held: () => Error): void {
	try {
		fs.mkdirSync(lockDir, { mode: 0o700 });
		return;
	} catch (error) {
		if (!isHeldNow(error)) throw error;
	}
	let lockMtimeMs: number | null = null;
	try {
		lockMtimeMs = fs.statSync(lockDir).mtimeMs;
	} catch {
		// The holder released between the failed mkdir and the stat; fall through to the retry.
	}
	if (lockMtimeMs !== null && Date.now() - lockMtimeMs <= MUTATION_LOCK_STALE_MS) {
		throw held();
	}
	if (lockMtimeMs !== null) {
		try {
			fs.rmSync(lockDir, { recursive: true, force: true });
		} catch {
			// A failed reclaim surfaces on the retry below.
		}
	}
	try {
		fs.mkdirSync(lockDir, { mode: 0o700 });
	} catch (error) {
		if (isHeldNow(error)) throw held();
		throw error;
	}
}

function assertMatchingLeaseToken(record: BackgroundRunRecord, token: string): void {
	if (!record.lease || record.lease.token !== token) throw new Error("background run lease token mismatch");
}

function isBackgroundRunLeaseActive(lease: BackgroundRunLease, now: Date): boolean {
	return new Date(lease.expiresAt).getTime() > now.getTime();
}

function isTerminalBackgroundRunStatus(status: BackgroundRunStatus): boolean {
	return status === "succeeded" || status === "failed" || status === "cancelled";
}

function compareClaimableScheduledPromptRunsOldestFirst(a: BackgroundRunRecord, b: BackgroundRunRecord): number {
	const dueA = a.source.dueAt ? normalizeIsoDateString(a.source.dueAt, "dueAt") : a.createdAt;
	const dueB = b.source.dueAt ? normalizeIsoDateString(b.source.dueAt, "dueAt") : b.createdAt;
	const dueComparison = dueA.localeCompare(dueB);
	if (dueComparison !== 0) return dueComparison;
	return a.createdAt.localeCompare(b.createdAt);
}

function readBackgroundRunDirectoryEntries(): fs.Dirent[] {
	const runsDir = backgroundRunsDirectoryPath();
	try {
		return fs.readdirSync(runsDir, { withFileTypes: true });
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
		throw new Error(`failed to list background runs: ${(error as Error).message}`);
	}
}

function normalizeListLimit(value: unknown): number {
	if (value === undefined || value === null) return DEFAULT_LIST_LIMIT;
	const limit = Number(value);
	if (!Number.isSafeInteger(limit) || limit <= 0) throw new Error("invalid background run list limit");
	return Math.min(limit, MAX_LIST_LIMIT);
}

function scopesEqual(a: BackgroundRunScope, b: BackgroundRunScope): boolean {
	if (a.kind !== b.kind) return false;
	if (a.kind === "persistent-room" && b.kind === "persistent-room") return a.roomId === b.roomId;
	if (a.kind === "room-consult" && b.kind === "room-consult") return a.sourceRoomId === b.sourceRoomId && a.targetRoomId === b.targetRoomId;
	return a.kind === "global-memory" && b.kind === "global-memory";
}

function removeUndefinedOptionalFields(record: BackgroundRunRecord): BackgroundRunRecord {
	return JSON.parse(JSON.stringify(record)) as BackgroundRunRecord;
}
