/**
 * Assets panel projection (assets contract §2, rung 3 — mockup v2).
 *
 * Pure logic for a room's Attachments: the room's ledger rows
 * (rows survive Memento/checkpoint) +
 * the thread's transferred task ids → compact row view-models.
 * The subline is the SINGLE status channel (no state badges); orphaned
 * shows as a dashed icon + muted title. Kept free of
 * React so the smoke suite can pin every state and the precedence order.
 */
import type { ShelfUnreadable } from "../../web-server/src/shelf-file-unreadable";
import { clockTime } from "./clock";
import { language, languageTag, plural, t } from "./words";

export interface AssetLedgerRowInput {
	taskId: string;
	/** The conversation the task was born in — origin disclosure, viewer-only. */
	conversationId?: string;
	templateId: string;
	templateVersion?: number;
	title: string;
	startedAt: string;
	endedAt?: string;
	outcome: "running" | "ok" | "error" | "aborted" | "orphaned";
	summary?: string;
	artifacts?: { relativePath: string; bytes: number; extension: string }[];
	exports?: { relativePath: string; savedTo: string; at: string }[];
	/** First-open stamp — unset on a done row means the green unread dot. */
	viewedAt?: string;
	/** The task this run revised (task_iterate) — the origin-story chain link. */
	iterateParentTaskId?: string;
}

/** A user-added shelf file (files UI slice) — the panel's second row source, from GET /api/persistent-agents/:id/files. */
export interface ShelfFileRowInput {
	name: string;
	bytes: number;
	mtimeMs: number;
	origin: "room" | "user";
	/** It came out of a mail or is a job's report: the person didn't add it themselves. */
	from?: "mail" | "folder" | "job" | "app";
	madeAt?: string;
	extension: string;
	unreadable?: ShelfUnreadable;
}

export interface AssetRowView {
	taskId: string;
	/** Set on user-added rows (files UI slice): the shelf filename the viewer serves via the room-files route. Task rows leave it unset. */
	userFileName?: string;
	/** That file came out of a mail, or is a job's report. */
	from?: "mail" | "folder" | "job" | "app";
	title: string;
	/** Icon-box label, e.g. "SVG" / "HTML". */
	iconLabel: string;
	orphan: boolean;
	/** The single status channel: a status word alone, or the time on plain done rows. */
	subline: string;
	/** When a file at rest was added or made, as its row shows it alone; nothing while the subline says something else. */
	when?: string;
	/**
	 * Done-and-never-opened — the steady green dot
	 * plus a "ready · time" subline. Decays to the plain row on first open.
	 */
	unread: boolean;
	/** "didn't finish" rows — the steady danger dot beside the shipped subline. */
	failed: boolean;
	inConversation: boolean;
	/**
	 * Origin disclosure for rows born in another conversation:
	 * "From an earlier thread · Jul 12". Empty for rows
	 * of the live conversation: the card's subline never carries origin; the
	 * viewer header is its only surface.
	 */
	originLine: string;
	templateId: string;
	templateVersion: number;
	summary: string;
	generatedAt: string;
	artifacts: { relativePath: string; bytes: number; extension: string }[];
	/** A user-added file the room can't read, and why: its card says so. */
	unreadable?: ShelfUnreadable;
}

export interface ProjectAssetRowsInput {
	/** taskIds of kind:"task" items already in the thread — the "in conversation" fact. */
	threadTaskIds: ReadonlySet<string>;
	/** The live conversation — rows born elsewhere get the viewer origin line. */
	liveConversationId?: string;
	/**
	 * The shelf's live truth (files-management slice): the set of names that
	 * actually exist on the shelf right now. When provided, task-row artifacts
	 * pointing at deleted shelf files drop, and a row whose every file is gone
	 * disappears — Delete really deletes, and the panel agrees with the folder
	 * instantly. Omit (undefined) while the shelf listing has not loaded yet,
	 * so a slow fetch never blanks the panel.
	 */
	shelfTruth?: ReadonlySet<string>;
	/**
	 * On a shared server the room's AI writes and edits these files too, and a
	 * file's time is its last change, so a person's file reads "updated"; the
	 * desktop says "added": a report saved to Files was never attached.
	 */
	sharedServer?: boolean;
	now: Date;
}

/**
 * The projection's shelfTruth claim for the current room — or undefined while
 * the loaded listing is not known-good for EXACTLY this room, so the
 * projection makes no shelf claims and file rows stay put. The known-for id
 * must reset together with the listing on every room change (App's room-change
 * effect; critical-fixes regression): a knownFor left standing across leave +
 * re-enter turns the just-emptied listing into an authoritative "the shelf is
 * empty" claim, and every file row vanishes until (unless) the refetch lands.
 */
export function shelfTruthForRoom(agentId: string | null | undefined, knownForAgentId: string | null, fileNames: readonly string[]): ReadonlySet<string> | undefined {
	if (!agentId || knownForAgentId !== agentId) return undefined;
	return new Set(fileNames);
}

/** "diagram-svg" → "diagram": the subline wants the family, not the registry id. */
export function assetTemplateShortName(templateId: string): string {
	const id = String(templateId ?? "").trim();
	return id.includes("-") ? id.slice(0, id.indexOf("-")) : id;
}

/**
 * Row titles name the THING, not the instruction (every document task in a
 * room shared the brief's "Create a polished…" prefix).
 * Prettified primary-artifact filename — extension dropped, dashes/underscores
 * to spaces. Rows without files keep the task title: nothing to name them yet.
 */
export function assetDisplayTitle(taskTitle: string, artifacts: AssetLedgerRowInput["artifacts"]): string {
	const name = artifacts?.[0]?.relativePath?.split("/").pop() ?? "";
	const stem = name.includes(".") ? name.slice(0, name.lastIndexOf(".")) : name;
	const pretty = stem.replace(/[-_]+/g, " ").trim();
	return pretty || taskTitle;
}

function iconLabelForRow(artifacts: AssetLedgerRowInput["artifacts"]): string {
	const extension = artifacts?.[0]?.extension ?? "";
	// Four characters cover the real registry outputs (HTML, PPTX, XLSX, SVG);
	// a 3-char cap rendered HTML as a truncated-looking "HTM".
	const cleaned = extension.replace(/^\./, "").toUpperCase();
	return cleaned.slice(0, 4) || "TXT";
}

function shortTime(iso: string | undefined, now: Date): string {
	if (!iso) return "";
	const when = new Date(iso);
	if (Number.isNaN(when.getTime())) return "";
	const sameDay = when.getFullYear() === now.getFullYear() && when.getMonth() === now.getMonth() && when.getDate() === now.getDate();
	if (sameDay) return clockTime(when);
	return when.toLocaleDateString(language() === "en" ? "en-US" : languageTag(), { month: "short", day: "numeric" });
}

/**
 * Unread = done, has files, never opened, never acted on. Attach and export
 * imply the user has seen the result, so their sublines stand and the green
 * dot never appears over them.
 */
function isUnreadRow(row: AssetLedgerRowInput, input: ProjectAssetRowsInput): boolean {
	if (row.outcome !== "ok" || (row.artifacts?.length ?? 0) === 0) return false;
	if (row.viewedAt) return false;
	if (input.threadTaskIds.has(row.taskId)) return false;
	if ((row.exports?.length ?? 0) > 0) return false;
	return true;
}

function withTime(word: string, row: AssetLedgerRowInput, input: ProjectAssetRowsInput): string {
	const when = shortTime(row.endedAt ?? row.startedAt, input.now);
	return when ? `${word} · ${when}` : word;
}

/** The moment a file at rest was made; nothing while its row has something else to say. */
function restingWhen(row: AssetLedgerRowInput, input: ProjectAssetRowsInput): string {
	if (row.outcome !== "ok" || input.threadTaskIds.has(row.taskId) || isUnreadRow(row, input)) return "";
	return shortTime(row.endedAt ?? row.startedAt, input.now);
}

function sublineForRow(row: AssetLedgerRowInput, input: ProjectAssetRowsInput): string {
	// Precedence: the most conversation-relevant fact wins; the subline stays a
	// single channel by design (thumbnails/badges dissolved at the grill).
	// Status words stand alone. "in workspace" is
	// GONE entirely (files-management slice): snapshot destinations are not
	// file state — an export changes nothing about the file on the shelf.
	if (input.threadTaskIds.has(row.taskId)) return withTime(t("in conversation"), row, input);
	// Plain "stopped": under option 4 the only way a task aborts is the user
	// pressing Stop — leaving a room no longer kills tasks, so the old
	// "stopped when you left" claim would be wrong for the normal case.
	if (row.outcome === "aborted") return t("stopped");
	if (row.outcome === "orphaned" || row.outcome === "running") {
		const dated = shortTime(row.endedAt ?? row.startedAt, input.now);
		return dated ? `${dated} · ${t("past session")}` : t("past session");
	}
	if (row.outcome === "error") return t("didn't finish");
	// Unread rows lead with the ready word: the
	// green dot says "news", the subline says what kind. Decays on first open.
	if (isUnreadRow(row, input)) return withTime(t("ready"), row, input);
	// Resting rows read verb + moment, one grammar for the whole list (taste
	// pass): "created · Jul 23" beside "attached · 17:14". The bare date the
	// row grammar used to rest on made room-made files the only rows whose
	// subline named no act at all — two formats in one list, and the quieter
	// one belonged to the files the room itself wrote.
	return withTime(t("created"), row, input);
}

/**
 * "From an earlier thread · Jul 12" — only for rows whose birth conversation
 * is known and differs from the live one. Both ids unknown → no claim made.
 */
function originLineForRow(row: AssetLedgerRowInput, input: ProjectAssetRowsInput): string {
	const born = String(row.conversationId ?? "").trim();
	const live = String(input.liveConversationId ?? "").trim();
	if (!born || !live || born === live) return "";
	const when = shortTime(row.endedAt ?? row.startedAt, input.now);
	return when ? `From an earlier thread · ${when}` : "From an earlier thread";
}

/**
 * The row's origin story, compressed to one viewer line (revise-in-place:
 * rows are files, runs accumulate INSIDE the row): walk the iterate chain to
 * the run that first made the file. "Created Jul 21 · revised Jul 27", with a
 * count once there is more than one revision. A chain whose root the ledger
 * no longer shows still tells the honest part: "Revised Jul 27".
 */
function reviseStoryForRow(row: AssetLedgerRowInput, rowsById: ReadonlyMap<string, AssetLedgerRowInput>, input: ProjectAssetRowsInput): string {
	if (!row.iterateParentTaskId) return "";
	const seen = new Set<string>([row.taskId]);
	let cursor: AssetLedgerRowInput = row;
	let revisions = 0;
	while (cursor.iterateParentTaskId) {
		const parent = rowsById.get(cursor.iterateParentTaskId);
		revisions += 1;
		if (!parent || seen.has(parent.taskId)) {
			// Root fell off the ledger (or a cyclic record — never loop): claim
			// only what is known.
			const revised = shortTime(row.endedAt ?? row.startedAt, input.now);
			return revised ? `Revised ${revised}` : "";
		}
		seen.add(parent.taskId);
		cursor = parent;
	}
	const created = shortTime(cursor.endedAt ?? cursor.startedAt, input.now);
	const revised = shortTime(row.endedAt ?? row.startedAt, input.now);
	if (!created || !revised) return revised ? `Revised ${revised}` : "";
	return revisions > 1 ? plural(revisions, "Created {created} · revised {n} time, last {revised}|Created {created} · revised {n} times, last {revised}", { created, revised }) : t("Created {created} · revised {revised}", { created, revised });
}

function shortDate(ms: number, now: Date): string {
	return shortTime(new Date(ms).toISOString(), now);
}

/**
 * User-added shelf files as rows (files UI slice): origin === "user" only —
 * room-made shelf files are already represented by their task rows. The
 * synthetic taskId (`file:<name>`) keys the list and the viewer selection;
 * `userFileName` routes the viewer to the room-files endpoint.
 */
function projectUserFileRows(shelfFiles: ShelfFileRowInput[], input: ProjectAssetRowsInput): AssetRowView[] {
	const rests = input.sharedServer ? t("updated") : t("added");
	return shelfFiles
		.filter((file) => file.origin === "user")
		.map((file) => {
			const stem = file.name.includes(".") ? file.name.slice(0, file.name.lastIndexOf(".")) : file.name;
			const when = shortDate(file.mtimeMs, input.now);
			const resting = file.from === "mail" ? "from a mail" : file.from === "folder" ? "from a folder" : file.from === "app" ? "from an app" : file.from === "job" ? "made by the room" : rests;
			return {
				taskId: `file:${file.name}`,
				userFileName: file.name,
				...(file.from ? { from: file.from } : {}),
				title: stem.replace(/[-_]+/g, " ").trim() || file.name,
				iconLabel: file.extension.replace(/^\./, "").toUpperCase().slice(0, 4) || "TXT",
				orphan: false,
				when,
				subline: when ? `${resting} · ${when}` : resting,
				unread: false,
				failed: false,
				inConversation: false,
				originLine: "",
				templateId: "",
				templateVersion: 1,
				summary: "",
				generatedAt: new Date(file.mtimeMs).toISOString(),
				artifacts: [{ relativePath: `files/${file.name}`, bytes: file.bytes, extension: file.extension }],
				...(file.unreadable ? { unreadable: file.unreadable } : {}),
			};
		});
}

/** Newest-first row view-models. Task rows and user-added files interleave by recency. */
export function projectAssetRows(rows: AssetLedgerRowInput[], input: ProjectAssetRowsInput, shelfFiles: ShelfFileRowInput[] = []): AssetRowView[] {
	const out: AssetRowView[] = [];
	const sorted = [...rows].sort((a, b) => (a.startedAt < b.startedAt ? 1 : a.startedAt > b.startedAt ? -1 : 0));
	const rowsById = new Map(rows.map((row) => [row.taskId, row]));
	// Rows are files (revise-in-place): a shelf file shows exactly one row —
	// the newest run that owns it. Walking newest-first, each files/ path is
	// claimed once; an older run whose files are ALL claimed by newer runs
	// folds into their origin story instead of piling up as a near-identical
	// row. Runs with tasks/ paths (legacy) or any unclaimed file
	// keep their row — folding never hides work that has no other row.
	const claimedShelfPaths = new Set<string>();
	for (const row of sorted) {
		// Shelf truth first: a deleted file's artifact drops, and a row that
		// listed only deleted files drops with it (rows are files; the file is
		// gone). Rows that never had artifacts (errors) are untouched.
		let rowArtifacts = row.artifacts ?? [];
		if (input.shelfTruth && rowArtifacts.length > 0) {
			const kept = rowArtifacts.filter((artifact) => !artifact.relativePath.startsWith("files/") || input.shelfTruth!.has(artifact.relativePath.slice("files/".length)));
			if (kept.length === 0) continue;
			rowArtifacts = kept;
		}
		const shelfPaths = rowArtifacts.map((artifact) => artifact.relativePath).filter((relativePath) => relativePath.startsWith("files/"));
		const folded = shelfPaths.length > 0 && shelfPaths.length === rowArtifacts.length && shelfPaths.every((relativePath) => claimedShelfPaths.has(relativePath));
		if (folded) continue;
		for (const relativePath of shelfPaths) claimedShelfPaths.add(relativePath);
		// A row still `running` belongs to an app that died with its task: the boot
		// sweep marks it, and one it couldn't mark reads the same.
		const orphan = row.outcome === "orphaned" || row.outcome === "running";
		out.push({
			taskId: row.taskId,
			title: assetDisplayTitle(row.title || "Specialist task", rowArtifacts),
			iconLabel: iconLabelForRow(rowArtifacts),
			orphan,
			subline: sublineForRow(row, input),
			when: restingWhen(row, input),
			unread: !orphan && isUnreadRow(row, input),
			failed: row.outcome === "error",
			inConversation: input.threadTaskIds.has(row.taskId),
			// The revise origin story wins the one viewer line when present (a
			// revised row's history IS its origin); plain rows keep the
			// earlier-thread disclosure.
			originLine: reviseStoryForRow(row, rowsById, input) || originLineForRow(row, input),
			templateId: row.templateId,
			templateVersion: typeof row.templateVersion === "number" && row.templateVersion >= 1 ? row.templateVersion : 1,
			summary: row.summary ?? "",
			generatedAt: row.endedAt ?? row.startedAt,
			artifacts: rowArtifacts,
		});
	}
	const userRows = projectUserFileRows(shelfFiles, input);
	if (userRows.length === 0) return out;
	// One list, ordered by when each file arrived on the shelf, whoever put it there.
	return [...out, ...userRows].sort((a, b) => (a.generatedAt < b.generatedAt ? 1 : a.generatedAt > b.generatedAt ? -1 : 0));
}

/**
 * The one shelf file a row stands for, when it stands for exactly one: user
 * rows always; done task rows whose single artifact is a shelf file. These are
 * the "file rows" that get the real Delete and the inline rename — a
 * multi-file or legacy tasks/ row is a run, not a file, and keeps the run
 * affordances (remove-from-list; the viewer's orphan Delete).
 */
export function rowShelfFileName(row: AssetRowView): string | null {
	if (row.userFileName) return row.userFileName;
	if (row.orphan) return null;
	if (row.artifacts.length !== 1) return null;
	const relativePath = row.artifacts[0]!.relativePath;
	return relativePath.startsWith("files/") ? relativePath.slice("files/".length) : null;
}

