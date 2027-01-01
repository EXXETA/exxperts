import { assetDisplayTitle, assetTemplateShortName, projectAssetRows, rowShelfFileName, type AssetLedgerRowInput } from "../../web-ui/src/assets-panel.js";
import { setComputerClock } from "../../web-ui/src/clock.js";

// Times are read on 24 hours here, whatever language this computer speaks.
setComputerClock("24");

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

const NOW = new Date("2026-07-18T15:00:00.000Z");
// Sublines render LOCAL wall-clock time — compute the expected strings with
// the same Date APIs so the smoke passes in any timezone.
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
function expectedShortTime(iso: string): string {
	const when = new Date(iso);
	const sameDay = when.getFullYear() === NOW.getFullYear() && when.getMonth() === NOW.getMonth() && when.getDate() === NOW.getDate();
	if (sameDay) return `${String(when.getHours()).padStart(2, "0")}:${String(when.getMinutes()).padStart(2, "0")}`;
	return `${MONTHS[when.getMonth()]} ${when.getDate()}`;
}
const artifact = (name: string) => ({ relativePath: name, bytes: 10, extension: name.slice(name.lastIndexOf(".")) });

function row(partial: Partial<AssetLedgerRowInput> & { taskId: string; outcome: AssetLedgerRowInput["outcome"]; startedAt: string }): AssetLedgerRowInput {
	return { templateId: "deck", title: `Task ${partial.taskId}`, ...partial } as AssetLedgerRowInput;
}

try {
	// Template short names: family before the first dash.
	assert(assetTemplateShortName("diagram-svg") === "diagram", "diagram-svg should shorten to diagram");
	assert(assetTemplateShortName("deck") === "deck", "deck should stay deck");

	// Subline precedence (row grammar, files-management slice): in conversation
	// > aborted > orphaned > error > ready > plain date. "in workspace" is GONE
	// (snapshot destinations are not file state), and resting room-made rows
	// show only their date.
	const base = { startedAt: "2026-07-18T13:41:00.000Z", endedAt: "2026-07-18T13:41:00.000Z", artifacts: [artifact("tasks/t/x.html")] };
	const projected = projectAssetRows(
		[
			row({ taskId: "tsk-conv", outcome: "ok", ...base, exports: [{ relativePath: "x", savedTo: "y", at: "z" }] }),
			row({ taskId: "tsk-ws", outcome: "ok", ...base, exports: [{ relativePath: "x", savedTo: "y", at: "z" }] }),
			row({ taskId: "tsk-stop", outcome: "aborted", ...base }),
			row({ taskId: "tsk-orphan", outcome: "orphaned", startedAt: "2026-07-15T09:00:00.000Z", endedAt: "2026-07-15T09:05:00.000Z", artifacts: [artifact("tasks/t/y.svg")] }),
			row({ taskId: "tsk-fail", outcome: "error", ...base, artifacts: [] }),
			// viewedAt: these fixtures pin the SEEN plain row (the unread state has
			// its own block below).
			row({ taskId: "tsk-plain", outcome: "ok", ...base, viewedAt: "2026-07-18T14:00:00.000Z" }),
			row({ taskId: "tsk-old", outcome: "ok", startedAt: "2026-07-15T10:00:00.000Z", endedAt: "2026-07-15T10:00:00.000Z", artifacts: [artifact("tasks/t/z.html")], viewedAt: "2026-07-15T11:00:00.000Z" }),
		],
		{ threadTaskIds: new Set(["tsk-conv"]), now: NOW },
	);
	const byId = new Map(projected.map((r) => [r.taskId, r]));
	assert(byId.get("tsk-conv")?.subline === `in conversation · ${expectedShortTime("2026-07-18T13:41:00.000Z")}`, `in-conversation wins and carries the time, got ${byId.get("tsk-conv")?.subline}`);
	assert(byId.get("tsk-conv")?.inConversation === true, "in-conversation flag should be set");
	assert(byId.get("tsk-ws")?.subline === `created · ${expectedShortTime("2026-07-18T13:41:00.000Z")}`, `exports no longer produce a subline ("in workspace" retired; export still implies seen), got ${byId.get("tsk-ws")?.subline}`);
	assert(byId.get("tsk-stop")?.subline === "stopped", `aborted subline, got ${byId.get("tsk-stop")?.subline}`);
	assert(byId.get("tsk-orphan")?.subline === `${expectedShortTime("2026-07-15T09:05:00.000Z")} · past session`, `orphan subline dated, got ${byId.get("tsk-orphan")?.subline}`);
	assert(byId.get("tsk-orphan")?.orphan === true, "orphan flag should be set");
	assert(byId.get("tsk-fail")?.subline === "didn't finish", `error subline, got ${byId.get("tsk-fail")?.subline}`);
	assert(byId.get("tsk-plain")?.subline === `created · ${expectedShortTime("2026-07-18T13:41:00.000Z")}`, `resting room-made rows read verb + moment, got ${byId.get("tsk-plain")?.subline}`);
	assert(byId.get("tsk-old")?.subline === `created · ${expectedShortTime("2026-07-15T10:00:00.000Z")}`, `other-day resting rows read verb + date, got ${byId.get("tsk-old")?.subline}`);
	assert(byId.get("tsk-plain")?.iconLabel === "HTML" && byId.get("tsk-orphan")?.iconLabel === "SVG", "icon labels carry the full extension up to 4 chars (HTML, not a truncated HTM)");

	// Ordering: newest-first by startedAt.
	const idsInOrder = projected.map((r) => r.taskId);
	assert(idsInOrder.indexOf("tsk-old") > idsInOrder.indexOf("tsk-plain"), "older rows must sort after newer rows");

	// A row left running belongs to an app that died with its task: it reads as a past session's, never as at work.
	const [survivor] = projectAssetRows([row({ taskId: "tsk-survivor", outcome: "running", startedAt: "2026-07-18T09:00:00.000Z" })], { threadTaskIds: new Set(), now: NOW });
	assert(survivor?.orphan === true && survivor.subline.endsWith("past session") && survivor.unread === false, `a row left running reads as a past session's, got ${survivor?.subline}`);

	// Display titles name the thing, not the instruction: prettified primary
	// artifact filename; rows without files keep the task title.
	assert(assetDisplayTitle("Create a polished…", [artifact("tasks/t/kimi3-vs-gpt56_benchmarks.html")]) === "kimi3 vs gpt56 benchmarks", "artifact filename prettifies into the title");
	assert(assetDisplayTitle("Create a polished…", []) === "Create a polished…", "no artifacts → task title stands");
	assert(assetDisplayTitle("Create a polished…", [artifact("tasks/t/v2.1-deck.final.html")]) === "v2.1 deck.final", "only the last extension drops");
	assert(byId.get("tsk-plain")?.title === "x", "projected rows carry the prettified artifact name");
	assert(byId.get("tsk-fail")?.title === "Task tsk-fail", "artifact-less rows keep the task title");

	// Origin line: rows born in another
	// conversation carry the viewer disclosure; the rail subline never does.
	const originRows = projectAssetRows(
		[
			row({ taskId: "tsk-here", outcome: "ok", conversationId: "conv-live", ...base }),
			row({ taskId: "tsk-earlier", outcome: "ok", conversationId: "conv-old", startedAt: "2026-07-12T10:00:00.000Z", endedAt: "2026-07-12T10:00:00.000Z", artifacts: [artifact("tasks/t/p.html")], viewedAt: "2026-07-12T11:00:00.000Z" }),
			row({ taskId: "tsk-unknown", outcome: "ok", ...base }),
		],
		{ threadTaskIds: new Set(), liveConversationId: "conv-live", now: NOW },
	);
	const originById = new Map(originRows.map((r) => [r.taskId, r]));
	assert(originById.get("tsk-here")?.originLine === "", "live-conversation rows carry no origin line");
	assert(originById.get("tsk-earlier")?.originLine === `From an earlier thread · ${expectedShortTime("2026-07-12T10:00:00.000Z")}`, `earlier-thread rows disclose origin, got ${originById.get("tsk-earlier")?.originLine}`);
	assert(originById.get("tsk-earlier")?.subline === `created · ${expectedShortTime("2026-07-12T10:00:00.000Z")}`, "the rail subline reads verb + moment; the thread-origin disclosure stays viewer-only");
	assert(originById.get("tsk-unknown")?.originLine === "", "rows without a recorded conversation make no origin claim");
	const noLiveConv = projectAssetRows(
		[row({ taskId: "tsk-earlier", outcome: "ok", conversationId: "conv-old", ...base })],
		{ threadTaskIds: new Set(), now: NOW },
	);
	assert(noLiveConv[0].originLine === "", "no live conversation known → no origin claim");

	// Green unread dot = done, has files, never
	// opened, never acted on — subline leads with "ready". Decays on viewedAt;
	// attach/export imply seen, so their sublines stand with no dot. Errors
	// carry the steady danger dot beside the shipped subline.
	const grammarRows = projectAssetRows(
		[
			row({ taskId: "tsk-fresh", outcome: "ok", ...base }),
			row({ taskId: "tsk-seen", outcome: "ok", ...base, viewedAt: "2026-07-18T14:00:00.000Z" }),
			row({ taskId: "tsk-acted", outcome: "ok", ...base, exports: [{ relativePath: "x", savedTo: "y", at: "z" }] }),
			row({ taskId: "tsk-broken", outcome: "error", ...base, artifacts: [] }),
		],
		{ threadTaskIds: new Set(), now: NOW },
	);
	const grammarById = new Map(grammarRows.map((r) => [r.taskId, r]));
	assert(grammarById.get("tsk-fresh")?.unread === true, "a never-opened done row is unread");
	assert(grammarById.get("tsk-fresh")?.subline === `ready · ${expectedShortTime("2026-07-18T13:41:00.000Z")}`, `unread subline leads with ready, got ${grammarById.get("tsk-fresh")?.subline}`);
	assert(grammarById.get("tsk-seen")?.unread === false, "viewedAt decays the unread state");
	assert(grammarById.get("tsk-seen")?.subline === `created · ${expectedShortTime("2026-07-18T13:41:00.000Z")}`, "a seen row rests on created + its moment");
	assert(grammarById.get("tsk-acted")?.unread === false && grammarById.get("tsk-acted")?.subline === `created · ${expectedShortTime("2026-07-18T13:41:00.000Z")}`, "export implies seen; the row rests on created + its moment (no workspace subline)");
	assert(grammarById.get("tsk-broken")?.failed === true && grammarById.get("tsk-broken")?.subline === "didn't finish", "error rows carry the failed flag beside the shipped subline");
	assert(grammarById.get("tsk-fresh")?.failed === false, "ok rows never carry the failed flag");

	// User-added shelf files (files UI slice): origin "user" projects a row with
	// the added-by-you marker, interleaved by recency; origin "room" projects
	// nothing (its task row already represents it).
	{
		const userRows = projectAssetRows(
			[
				{ taskId: "tsk-mid", conversationId: "c1", templateId: "deck-html", title: "Deck", startedAt: "2026-07-16T10:00:00.000Z", endedAt: "2026-07-16T10:05:00.000Z", outcome: "ok", artifacts: [{ relativePath: "files/deck.html", bytes: 5, extension: ".html" }] },
			],
			{ threadTaskIds: new Set(), liveConversationId: "c1", now: NOW },
			[
				{ name: "contract-acme.pdf", bytes: 2048, mtimeMs: Date.parse("2026-07-17T09:00:00.000Z"), origin: "user", extension: ".pdf" },
				{ name: "deck.html", bytes: 5, mtimeMs: Date.parse("2026-07-16T10:05:00.000Z"), origin: "room", madeAt: "2026-07-16T10:05:00.000Z", extension: ".html" },
			],
		);
		const userRow = userRows.find((row) => row.userFileName === "contract-acme.pdf");
		assert(Boolean(userRow), "a user-origin shelf file must project a row");
		assert(userRow?.taskId === "file:contract-acme.pdf", `user rows carry the synthetic file: id, got ${userRow?.taskId}`);
		assert(userRow?.subline === `added · ${expectedShortTime("2026-07-17T09:00:00.000Z")}`, `user rows read added, got ${userRow?.subline}`);
		assert(userRow?.title === "contract acme", `user row titles prettify the stem, got ${userRow?.title}`);
		assert(userRow?.artifacts[0]?.relativePath === "files/contract-acme.pdf", "user rows point at the shelf path");
		assert(!userRows.some((row) => row.taskId === "file:deck.html"), "room-origin shelf files never project a second row");
		const newerFirst = userRows.findIndex((row) => row.userFileName === "contract-acme.pdf") < userRows.findIndex((row) => row.taskId === "tsk-mid");
		assert(newerFirst, "user rows interleave by recency (newer user file above the older task row)");
	}

	// On a shared server the room's AI writes and edits the room's files, and a
	// file's time is its last change: a person's upload and a file the AI wrote
	// (neither has a ledger record) both read "updated"; the desktop says "added".
	{
		const files = [
			{ name: "report.md", bytes: 60, mtimeMs: Date.parse("2026-07-17T09:00:00.000Z"), origin: "user" as const, extension: ".md" },
			{ name: "notes-plan.md", bytes: 104, mtimeMs: Date.parse("2026-07-17T09:30:00.000Z"), origin: "user" as const, extension: ".md" },
		];
		const shared = projectAssetRows([], { threadTaskIds: new Set(), sharedServer: true, now: NOW }, files);
		const desktop = projectAssetRows([], { threadTaskIds: new Set(), sharedServer: false, now: NOW }, files);
		for (const file of files) {
			const when = expectedShortTime(new Date(file.mtimeMs).toISOString());
			const sharedLine = shared.find((row) => row.userFileName === file.name)?.subline;
			const desktopLine = desktop.find((row) => row.userFileName === file.name)?.subline;
			assert(sharedLine === `updated · ${when}`, `on a shared server ${file.name} reads updated, got ${sharedLine}`);
			assert(desktopLine === `added · ${when}`, `on the desktop ${file.name} reads added, got ${desktopLine}`);
		}
	}

	// Rows are files (revise-in-place): a revise run's row claims the shelf
	// file; the older run whose files are ALL claimed folds into the origin
	// story. Rows with tasks/ paths or any unclaimed file keep their row.
	{
		const foldRows = projectAssetRows(
			[
				{ taskId: "tsk-v1", conversationId: "c1", templateId: "deck-html", title: "Deck", startedAt: "2026-07-14T10:00:00.000Z", endedAt: "2026-07-14T10:05:00.000Z", outcome: "ok", viewedAt: "2026-07-14T11:00:00.000Z", artifacts: [{ relativePath: "files/deck.html", bytes: 5, extension: ".html" }] },
				{ taskId: "tsk-v2", conversationId: "c1", templateId: "deck-html", title: "make it shorter", startedAt: "2026-07-16T10:00:00.000Z", endedAt: "2026-07-16T10:05:00.000Z", outcome: "ok", iterateParentTaskId: "tsk-v1", artifacts: [{ relativePath: "files/deck.html", bytes: 4, extension: ".html" }] },
				{ taskId: "tsk-legacy", conversationId: "c1", templateId: "deck-html", title: "Old", startedAt: "2026-07-10T10:00:00.000Z", endedAt: "2026-07-10T10:05:00.000Z", outcome: "ok", viewedAt: "2026-07-10T11:00:00.000Z", artifacts: [{ relativePath: "tasks/tsk-legacy/deck.html", bytes: 5, extension: ".html" }] },
				{ taskId: "tsk-mixed", conversationId: "c1", templateId: "deck-html", title: "Mixed", startedAt: "2026-07-12T10:00:00.000Z", endedAt: "2026-07-12T10:05:00.000Z", outcome: "ok", viewedAt: "2026-07-12T11:00:00.000Z", artifacts: [{ relativePath: "files/deck.html", bytes: 5, extension: ".html" }, { relativePath: "files/extra.svg", bytes: 5, extension: ".svg" }] },
			],
			{ threadTaskIds: new Set(), liveConversationId: "c1", now: NOW },
		);
		const foldIds = foldRows.map((r) => r.taskId);
		assert(foldIds.includes("tsk-v2"), "the newest run owning the file keeps the row");
		assert(!foldIds.includes("tsk-v1"), "the fully-claimed older run folds (one document = one row)");
		assert(foldIds.includes("tsk-legacy"), "tasks/-path rows never fold");
		assert(foldIds.includes("tsk-mixed"), "a run with any unclaimed file keeps its row");
		const v2 = foldRows.find((r) => r.taskId === "tsk-v2");
		assert(v2?.originLine === `Created ${expectedShortTime("2026-07-14T10:05:00.000Z")} · revised ${expectedShortTime("2026-07-16T10:05:00.000Z")}`, `revise rows carry the origin story, got ${v2?.originLine}`);
		assert(v2?.unread === true && v2.subline.startsWith("ready"), "a fresh revision is news (unread + ready)");

		// Two revisions: the chain counts; a broken chain claims only the honest part.
		const chainRows = projectAssetRows(
			[
				{ taskId: "tsk-r2", conversationId: "c1", templateId: "deck-html", title: "again", startedAt: "2026-07-17T10:00:00.000Z", endedAt: "2026-07-17T10:05:00.000Z", outcome: "ok", iterateParentTaskId: "tsk-r1", artifacts: [{ relativePath: "files/deck.html", bytes: 4, extension: ".html" }] },
				{ taskId: "tsk-r1", conversationId: "c1", templateId: "deck-html", title: "shorter", startedAt: "2026-07-16T10:00:00.000Z", endedAt: "2026-07-16T10:05:00.000Z", outcome: "ok", iterateParentTaskId: "tsk-v0", artifacts: [{ relativePath: "files/deck.html", bytes: 4, extension: ".html" }] },
				{ taskId: "tsk-v0", conversationId: "c1", templateId: "deck-html", title: "Deck", startedAt: "2026-07-14T10:00:00.000Z", endedAt: "2026-07-14T10:05:00.000Z", outcome: "ok", viewedAt: "2026-07-14T11:00:00.000Z", artifacts: [{ relativePath: "files/deck.html", bytes: 5, extension: ".html" }] },
			],
			{ threadTaskIds: new Set(), liveConversationId: "c1", now: NOW },
		);
		const r2 = chainRows.find((r) => r.taskId === "tsk-r2");
		assert(chainRows.filter((r) => ["tsk-r2", "tsk-r1", "tsk-v0"].includes(r.taskId)).length === 1, "a whole revise chain collapses to one row");
		assert(r2?.originLine === `Created ${expectedShortTime("2026-07-14T10:05:00.000Z")} · revised 2 times, last ${expectedShortTime("2026-07-17T10:05:00.000Z")}`, `multi-revision story counts, got ${r2?.originLine}`);
		const brokenRows = projectAssetRows(
			[{ taskId: "tsk-lone", conversationId: "c1", templateId: "deck-html", title: "again", startedAt: "2026-07-17T10:00:00.000Z", endedAt: "2026-07-17T10:05:00.000Z", outcome: "ok", iterateParentTaskId: "tsk-gone", artifacts: [{ relativePath: "files/deck.html", bytes: 4, extension: ".html" }] }],
			{ threadTaskIds: new Set(), liveConversationId: "c1", now: NOW },
		);
		assert(brokenRows[0]?.originLine === `Revised ${expectedShortTime("2026-07-17T10:05:00.000Z")}`, `a chain whose root is gone claims only the revision, got ${brokenRows[0]?.originLine}`);
	}

	// Shelf truth (unified delete): a deleted shelf file drops its artifact and
	// its row; unknown truth (listing not loaded) makes no claims.
	{
		const truthRows = [
			{ taskId: "tsk-alive", conversationId: "c1", templateId: "deck-html", title: "Alive", startedAt: "2026-07-16T10:00:00.000Z", endedAt: "2026-07-16T10:05:00.000Z", outcome: "ok" as const, viewedAt: "x", artifacts: [{ relativePath: "files/alive.html", bytes: 5, extension: ".html" }] },
			{ taskId: "tsk-gone", conversationId: "c1", templateId: "deck-html", title: "Gone", startedAt: "2026-07-15T10:00:00.000Z", endedAt: "2026-07-15T10:05:00.000Z", outcome: "ok" as const, viewedAt: "x", artifacts: [{ relativePath: "files/gone.html", bytes: 5, extension: ".html" }] },
			{ taskId: "tsk-half", conversationId: "c1", templateId: "deck-html", title: "Half", startedAt: "2026-07-14T10:00:00.000Z", endedAt: "2026-07-14T10:05:00.000Z", outcome: "ok" as const, viewedAt: "x", artifacts: [{ relativePath: "files/gone.html", bytes: 5, extension: ".html" }, { relativePath: "files/alive.html", bytes: 5, extension: ".html" }] },
			{ taskId: "tsk-legacy2", conversationId: "c1", templateId: "deck-html", title: "Legacy", startedAt: "2026-07-13T10:00:00.000Z", endedAt: "2026-07-13T10:05:00.000Z", outcome: "ok" as const, viewedAt: "x", artifacts: [{ relativePath: "tasks/tsk-legacy2/x.html", bytes: 5, extension: ".html" }] },
		];
		const truth = new Set(["alive.html"]);
		const withTruth = projectAssetRows(truthRows, { threadTaskIds: new Set(), liveConversationId: "c1", shelfTruth: truth, now: NOW });
		const truthIds = withTruth.map((r) => r.taskId);
		assert(truthIds.includes("tsk-alive"), "a row whose file exists stays");
		assert(!truthIds.includes("tsk-gone"), "a row whose only file was deleted disappears");
		assert(truthIds.includes("tsk-legacy2"), "tasks/-path rows are untouched by shelf truth");
		// tsk-half keeps only the surviving artifact — but alive.html is claimed
		// by the newer tsk-alive, so the fully-claimed remainder folds too.
		assert(!truthIds.includes("tsk-half"), "a row reduced to files another row owns folds away");
		const noTruth = projectAssetRows(truthRows, { threadTaskIds: new Set(), liveConversationId: "c1", now: NOW });
		assert(noTruth.some((r) => r.taskId === "tsk-gone"), "without a loaded listing the projection makes no shelf claims");

		// Room re-entry regression (critical fix): shelfTruthForRoom is how the
		// App derives the claim, keyed on the room the listing is known-good
		// for. Replay leave + re-enter: the room-change effect resets the
		// listing AND knownFor together — a knownFor left standing (the bug)
		// would turn the emptied listing into an authoritative empty-shelf
		// claim and filter every file row until the refetch lands.
		const { shelfTruthForRoom } = await import("../../web-ui/src/assets-panel.js");
		assert([...shelfTruthForRoom("room-a", "room-a", ["alive.html"])!].join() === "alive.html", "a listing known-good for this room is the truth");
		// The bug's state: listing emptied, knownFor stale on the re-entered room.
		const staleClaim = shelfTruthForRoom("room-a", "room-a", []);
		assert(staleClaim && staleClaim.size === 0, "same-room knownFor over an empty listing IS an empty-shelf claim — which is why knownFor must reset with the listing");
		// The fixed reset state: knownFor cleared with the listing → no claim,
		// so re-entry keeps every file row while the refetch is in flight.
		const resetClaim = shelfTruthForRoom("room-a", null, []);
		assert(resetClaim === undefined, "after the room-change reset (knownFor null) the projection must make no shelf claims");
		const reentryRows = projectAssetRows(truthRows, { threadTaskIds: new Set(), liveConversationId: "c1", ...(resetClaim ? { shelfTruth: resetClaim } : {}), now: NOW });
		assert(reentryRows.some((r) => r.taskId === "tsk-gone") && reentryRows.some((r) => r.taskId === "tsk-alive"), "re-entry before the listing loads must keep every file row");
		assert(shelfTruthForRoom("room-b", "room-a", ["alive.html"]) === undefined, "another room's listing is never this room's truth");
	}

	// File rows (unified delete + rename targets): exactly-one-shelf-file rows.
	{
		const fileRows = projectAssetRows(
			[
				{ taskId: "tsk-one", conversationId: "c1", templateId: "deck-html", title: "One", startedAt: "2026-07-16T10:00:00.000Z", endedAt: "2026-07-16T10:05:00.000Z", outcome: "ok" as const, viewedAt: "x", artifacts: [{ relativePath: "files/one.html", bytes: 5, extension: ".html" }] },
				{ taskId: "tsk-many", conversationId: "c1", templateId: "deck-html", title: "Many", startedAt: "2026-07-15T10:00:00.000Z", endedAt: "2026-07-15T10:05:00.000Z", outcome: "ok" as const, viewedAt: "x", artifacts: [{ relativePath: "files/a.html", bytes: 5, extension: ".html" }, { relativePath: "files/b.svg", bytes: 5, extension: ".svg" }] },
				{ taskId: "tsk-store", conversationId: "c1", templateId: "deck-html", title: "Store", startedAt: "2026-07-14T10:00:00.000Z", endedAt: "2026-07-14T10:05:00.000Z", outcome: "ok" as const, viewedAt: "x", artifacts: [{ relativePath: "tasks/tsk-store/x.html", bytes: 5, extension: ".html" }] },
			],
			{ threadTaskIds: new Set(), liveConversationId: "c1", now: NOW },
			[{ name: "mine.pdf", bytes: 9, mtimeMs: Date.parse("2026-07-17T09:00:00.000Z"), origin: "user", extension: ".pdf" }],
		);
		const byTask = new Map(fileRows.map((r) => [r.taskId, r]));
		assert(rowShelfFileName(byTask.get("tsk-one")!) === "one.html", "a single-shelf-file task row is a file row");
		assert(rowShelfFileName(byTask.get("tsk-many")!) === null, "a multi-file run is not a file row");
		assert(rowShelfFileName(byTask.get("tsk-store")!) === null, "a legacy store row is not a file row");
		assert(rowShelfFileName(byTask.get("file:mine.pdf")!) === "mine.pdf", "user rows are always file rows");
	}

	console.log("assets panel projection smoke passed");
} catch (error) {
	console.error(error instanceof Error ? error.stack || error.message : error);
	process.exitCode = 1;
}
