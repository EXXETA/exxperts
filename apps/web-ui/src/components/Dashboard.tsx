import { whenForgotten } from "./kept-state";
import { useEffect, useState, type ReactNode } from "react";
import { apiFetch } from "../api";
import { clock, clockHour } from "../clock";
import { knownRemoteClientContext, refreshRemoteClientContext, sharedServerRole, useRemoteClientContext } from "../remote-client-context";
import { Choices } from "./choices";
import { ArchiveIcon, BrainIcon, ChevronDownIcon, CloseIcon, DownloadIcon } from "./icons";
import { RoomDoor, roomColour } from "./room-door";
import { WEEKDAYS } from "../usage-view";
import { UsagePage } from "./usage-page";
import { BarsChart, Rhythm, ToRooms, UsageEmpty, UsageMark, UsagePlaceholder, UsageWaiting } from "./usage-parts";
import { canonicalModelName, formatModelWithProvider, modelDisplayName } from "../model-names";
import {
	COMPANY_USAGE_CSV_HOVER,
	COMPANY_USAGE_EMPTY,
	COMPANY_USAGE_LINE,
	COMPANY_USAGE_TITLE,
	SHARED_USAGE_EMPTY,
	SHARED_USAGE_FOOTER,
	SHARED_USAGE_MODELS_HINT,
	SHARED_USAGE_ROOMS_HINT,
	SHARED_USAGE_UNAVAILABLE_ROOM,
	SHARED_USAGE_UNREADABLE,
	allInput,
	cacheWords,
} from "../usage-words";
import { plural, t } from "../words";
import { withParts } from "../words-with-parts";

interface UsageRow {
	agent: string;
	model?: string;
	modelLabel?: string;
	/** the model's name as the usage's model rows show it */
	modelName?: string;
	provider?: string;
}

type Range = "24h" | "7d" | "30d" | "all";
const RANGES: { id: Range; label: string }[] = [
	{ id: "24h", label: "24h" },
	{ id: "7d", label: "7d" },
	{ id: "30d", label: "30d" },
	{ id: "all", label: "All" },
];

// Rows shown before a bar list collapses behind "Show all". Collapse only
// kicks in past limit+1 so we never hide a single row behind a same-size button.
const BAR_COLLAPSE_LIMIT = 6;

const KIND_LABELS: Record<string, string> = {
	chat: "Chat",
	upkeep: "Upkeep",
	scheduled: "Scheduled",
	hivemind: "Ask your rooms",
	cli: "CLI",
	consult: "Consult",
	task: "Jobs",
};

function fmtTok(n: number): string {
	if (n < 1000) return String(n);
	if (n < 10_000) return (n / 1000).toFixed(1) + "k";
	if (n < 1_000_000) return Math.round(n / 1000) + "k";
	return (n / 1_000_000).toFixed(1) + "M";
}

function fmtAgo(ts: number): string {
	const s = Math.round((Date.now() - ts) / 1000);
	if (s < 60) return t("{n}s ago", { n: s });
	if (s < 3600) return t("{n}m ago", { n: Math.round(s / 60) });
	if (s < 86400) return t("{n}h ago", { n: Math.round(s / 3600) });
	return t("{n}d ago", { n: Math.round(s / 86400) });
}

function turnsNote(turns: number): string {
	return plural(turns, "{n} turn|{n} turns");
}

type ModelFields = Pick<UsageRow, "model" | "modelLabel" | "modelName" | "provider">;

function modelCell(row: ModelFields): string {
	return row.modelName || modelDisplayName(row) || "?";
}

/** Same cell, with the provider added: the table shows names, hover disambiguates. */
function modelCellTitle(row: ModelFields): string | undefined {
	const full = formatModelWithProvider(row.modelName || modelDisplayName(row), canonicalModelName(row).provider);
	return full && full !== modelCell(row) ? full : undefined;
}

const CONTEXT_RETRY_MS = 5000;

// A shared server gives each person their own usage and its admin the
// company's totals, never this computer's whole log. The page must not ask for that
// read there, so nothing reads usage until the server has said which
// kind it is. useRemoteClientContext says "this computer" before that and
// after a failed read, so only an answer opens either page.
/** The server has said on this page whose usage this is: going back, the page needn't ask again before it shows any. */
let answeredHere = false;
whenForgotten(() => { answeredHere = false; });

export function Dashboard({ onLeave }: { /** In Settings: a link to a room, or to all of them, was pressed. */ onLeave?: () => void }) {
	const context = useRemoteClientContext();
	const { sharedServer } = context;
	const [contextKnown, setContextKnown] = useState(() => answeredHere || knownRemoteClientContext()?.sharedServer === true);
	useEffect(() => {
		if (contextKnown) return;
		let alive = true;
		let retry: ReturnType<typeof setTimeout> | undefined;
		const ask = () => {
			void refreshRemoteClientContext().then((result) => {
				if (!alive) return;
				if (result === "answered") setContextKnown(answeredHere = true);
				else if (result === "no answer") retry = setTimeout(ask, CONTEXT_RETRY_MS);
			});
		};
		ask();
		return () => { alive = false; clearTimeout(retry); };
	}, [contextKnown]);
	if (!contextKnown) return <UsageWaiting />;
	if (sharedServer) return <SharedUsage admin={sharedServerRole(context) === "admin"} />;
	return <UsagePage onLeave={onLeave} />;
}

// The words for each background kind inside a sentence; the kind ids are stored and never shown.
const BACKGROUND_KIND_WORDS: Record<string, string> = {
	upkeep: t("upkeep"),
	consult: t("consult"),
	scheduled: t("scheduled"),
	hivemind: KIND_LABELS.hivemind,
	cli: t("cli"),
};

interface BarListRow {
	key: string;
	name: string;
	/** Beside the name: a room's door, or an icon for what is no room. */
	mark?: ReactNode;
	/** The room whose colour the bar takes. */
	room?: string;
	tag?: string;
	/** What the bar's share counts. */
	share: number;
	detail: string;
	subDetail?: string;
}

/** Rows folded behind one quiet header row below the list; no rows, no fold. */
interface BarListFold {
	label: string;
	detail: string;
	share: number;
	rows: BarListRow[];
	open: boolean;
	onToggle: () => void;
}

function BarList({
	rows,
	shareBase,
	selected,
	onSelect,
	expanded,
	onToggleExpanded,
	collapseNoun,
	fold,
}: {
	rows: BarListRow[];
	shareBase: number;
	selected: string;
	onSelect: (key: string) => void;
	expanded: boolean;
	onToggleExpanded: () => void;
	collapseNoun: "rooms" | "models";
	fold?: BarListFold;
}) {
	const collapsible = rows.length > BAR_COLLAPSE_LIMIT + 1;
	const visible = collapsible && !expanded ? rows.filter((r, i) => i < BAR_COLLAPSE_LIMIT || r.key === selected) : rows;
	const pct = (cost: number) => (shareBase > 0 ? (cost / shareBase) * 100 : 0);
	// A selected folded row keeps the fold open so the active filter never hides.
	const foldSelected = fold != null && fold.rows.some((r) => r.key === selected);
	const foldOpen = fold != null && (fold.open || foldSelected);
	const renderRow = (r: BarListRow, folded = false) => {
		const sharePct = pct(r.share);
		const isSelected = selected === r.key;
		return (
			<div key={r.key} className={folded ? "bar-fold-row" : undefined}>
				<button
					type="button"
					className={`bar-row${r.mark ? " has-mark" : ""}${r.room ? " has-room-colour" : ""}${isSelected ? " selected" : ""}${selected !== "all" && !isSelected ? " dim" : ""}`}
					style={r.room ? roomColour(r.room) : undefined}
					aria-pressed={isSelected}
					onClick={() => onSelect(r.key)}
				>
					{r.mark}
					<div className="name">
						{r.name}
						{r.tag && <span className="bar-tag">{r.tag}</span>}
					</div>
					<div className="bar-track"><div className="bar-fill" style={{ width: `${sharePct}%` }} /></div>
					<div className="pct">{sharePct.toFixed(1)}%</div>
					<div className="num">{r.detail}</div>
				</button>
				{r.subDetail && <div className="bar-subdetail">{r.subDetail}</div>}
			</div>
		);
	};
	return (
		<>
			{visible.map((r) => renderRow(r))}
			{collapsible && (
				<button type="button" className="bar-row-more" onClick={onToggleExpanded}>
					{expanded ? (collapseNoun === "rooms" ? t("Show top rooms only") : t("Show top models only")) : collapseNoun === "rooms" ? t("Show all {n} rooms", { n: rows.length }) : t("Show all {n} models", { n: rows.length })}
					<ChevronDownIcon size={16} />
				</button>
			)}
			{fold && fold.rows.length > 0 && (
				<>
					<button
						type="button"
						className={`bar-row bar-row-fold has-mark${selected !== "all" && !foldSelected ? " dim" : ""}`}
						aria-expanded={foldOpen}
						onClick={fold.onToggle}
					>
						<UsageMark><ArchiveIcon /></UsageMark>
						<div className="name">
							{fold.label}
							<span className="fold-caret"><ChevronDownIcon size={16} /></span>
						</div>
						<div className="bar-track"><div className="bar-fill" style={{ width: `${pct(fold.share)}%` }} /></div>
						<div className="pct">{pct(fold.share).toFixed(1)}%</div>
						<div className="num">{fold.detail}</div>
					</button>
					{foldOpen && fold.rows.map((r) => renderRow(r, true))}
				</>
			)}
		</>
	);
}

/** A bar per period, with its first, middle and last day under it and the sums at its foot. */
function TokenChart({ buckets: given, unit }: { buckets: TokenBucket[]; unit: string }) {
	// An hour comes as "17".
	const buckets = unit === "hour" && clock() === "12" ? given.map((bucket) => ({ ...bucket, label: clockHour(Number(bucket.label)) })) : given;
	const total = buckets.reduce((s, b) => s + b.tokens, 0);
	const totalTurns = buckets.reduce((s, b) => s + b.turns, 0);
	if (total === 0) return <div className="chart-empty">No activity in this range.</div>;
	const most = Math.max(...buckets.map((b) => b.tokens));
	const mid = Math.floor((buckets.length - 1) / 2);
	const axis = buckets.length <= 1 ? [buckets[0].label] : [...new Set([buckets[0].label, buckets[mid].label, buckets[buckets.length - 1].label])];
	return (
		<div className="chart-wrap">
			<BarsChart bars={buckets.map((b, i) => ({ start: i, name: `${b.label}, ${turnsNote(b.turns)}`, count: b.tokens }))} label={unit === "hour" ? t("Tokens per hour") : t("Tokens per day")} words={(bar) => t("{tokens} tokens", { tokens: fmtTok(bar.count) })} mark={fmtTok} />
			<div className="chart-axis">
				{axis.map((l, i) => <span key={i}>{l}</span>)}
			</div>
			<div className="chart-legend">
				<span><strong>{fmtTok(total)}</strong> tokens</span>
				<span><strong>{totalTurns.toLocaleString()}</strong> turn{totalTurns === 1 ? "" : "s"}</span>
				<span>{withParts(unit === "hour" ? t("peak {most}/hour") : t("peak {most}/day"), { most: <strong>{fmtTok(most)}</strong> })}</span>
			</div>
		</div>
	);
}

/** The hour of the week with the most turns, in words. */
function busiestHour(week: readonly number[][]): string {
	const [day, hour, most] = week.flatMap((hours, at) => hours.map((count, when) => [at, when, count] as const)).reduce((a, b) => (b[2] > a[2] ? b : a), [0, 0, 0] as const);
	return most > 0 ? t("You ask the most on {day}s at {hour}, local time.", { day: WEEKDAYS[day], hour: clockHour(hour) }) : "Turns by weekday and hour, local time.";
}

// --- On a shared server: turns and tokens, no money ---------------------------
// Every token count here is all of it: input with the prompt cache, plus output.

interface TokenTotals {
	input: number;
	output: number;
	cacheRead: number;
	cacheWrite: number;
	turns: number;
	activeDays: number;
}

interface TokenBucket {
	label: string;
	ts?: number;
	turns: number;
	tokens: number;
}

interface TokenModel {
	id: string;
	label: string;
	rawIds: number;
	turns: number;
	tokens: number;
}

/** One turn of the person's own, as `/api/usage/mine` gives it: no money, no person. */
interface OwnTurn extends ModelFields {
	ts: number;
	agent: string;
	kind?: string;
	input: number;
	output: number;
	cacheRead: number;
	cacheWrite: number;
}

interface OwnUsagePayload {
	range: Range;
	model: string;
	models: { id: string; label: string; turns: number; rawIds: number }[];
	agent: string;
	/** The names of the person's rooms that still exist, archived ones included; a room with none is deleted. */
	agentNames: Record<string, string>;
	totals: TokenTotals;
	previous: { turns: number; tokens: number } | null;
	byAgent: { agent: string; retired: boolean; turns: number; tokens: number; kinds: Record<string, { turns: number }> }[];
	byModel: TokenModel[];
	series: { kind: "hourly" | "daily"; buckets: TokenBucket[] };
	weekHour: number[][];
	/** The newest turns after the filters, and how many there are in all. */
	recent: { rows: OwnTurn[]; total: number };
}

interface CompanyUsagePayload {
	range: CompanyRange;
	model: string;
	models: { id: string; label: string; turns: number; rawIds: number }[];
	totals: TokenTotals;
	byModel: TokenModel[];
	series: { kind: "daily"; buckets: TokenBucket[] };
}

type CompanyRange = "7d" | "30d" | "all";
const COMPANY_RANGES: { id: CompanyRange; label: string }[] = RANGES.filter((r): r is { id: CompanyRange; label: string } => r.id !== "24h");

/**
 * What a part's last answer was. A refusal is apart from a failure: the
 * company's routes refuse anyone who is no longer the admin, and that part
 * then goes and asks no more.
 */
type PartAnswer<T> = { kind: "waiting" } | { kind: "shown"; data: T } | { kind: "failed" } | { kind: "refused" };

/**
 * Asks now and each time the tab is shown again, never on a timer: on a shared
 * server a read of the usage log costs everyone, so it runs only when someone
 * looks. A hidden tab asks nothing.
 */
function askWhenShown(ask: () => void): () => void {
	const onShow = () => {
		if (!document.hidden) ask();
	};
	onShow();
	document.addEventListener("visibilitychange", onShow);
	return () => document.removeEventListener("visibilitychange", onShow);
}

function useUsageAnswer<T>(url: string): { answer: PartAnswer<T>; askAgain: () => void } {
	const [answer, setAnswer] = useState<PartAnswer<T>>({ kind: "waiting" });
	const [asked, setAsked] = useState(0);
	useEffect(() => {
		let cancelled = false;
		let refused = false;
		let requestSeq = 0;
		const stop = askWhenShown(() => {
			if (refused) return;
			// A slow older answer must not overwrite a newer one.
			const seq = ++requestSeq;
			apiFetch(url)
				.then(async (r): Promise<PartAnswer<T>> => (r.ok ? { kind: "shown", data: await r.json() } : r.status === 403 ? { kind: "refused" } : { kind: "failed" }))
				.catch((): PartAnswer<T> => ({ kind: "failed" }))
				.then((next) => {
					if (cancelled || seq !== requestSeq) return;
					if (next.kind === "refused") refused = true;
					setAnswer(next);
				});
		});
		return () => { cancelled = true; stop(); };
	}, [url, asked]);
	const askAgain = () => {
		setAnswer({ kind: "waiting" });
		setAsked((n) => n + 1);
	};
	return { answer, askAgain };
}

/** In place of a part whose usage the server could not give, with the one way on. */
function UsageUnreadable({ onTryAgain }: { onTryAgain: () => void }) {
	return (
		<div className="usage-card sub usage-unreadable">
			<span>{SHARED_USAGE_UNREADABLE}</span> <button type="button" className="rs-btn rs-btn-sm" onClick={onTryAgain}>Try again</button>
		</div>
	);
}

function RangeToggle<R extends string>({ ranges, value, onChange }: { ranges: { id: R; label: string }[]; value: R; onChange: (range: R) => void }) {
	return (
		<Choices className="range-toggle" role="group" aria-label="Time range">
			{ranges.map((r) => (
				<button key={r.id} type="button" className={value === r.id ? "active" : ""} aria-pressed={value === r.id} onClick={() => onChange(r.id)}>
					{r.label}
				</button>
			))}
		</Choices>
	);
}

function ModelSelect({ models, value, onChange }: { models: { id: string; label: string }[]; value: string; onChange: (model: string) => void }) {
	if (models.length <= 1) return null;
	return (
		<select className="model-select" aria-label="Model" value={value} onChange={(e) => onChange(e.target.value)}>
			<option value="all">All models</option>
			{models.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
		</select>
	);
}

function rangeTitle(range: Range): string {
	return range === "24h" ? "Last 24 hours" : range === "7d" ? "Last 7 days" : range === "30d" ? "Last 30 days" : "All time";
}

/** Turns, all input and output: the three counts a shared server shows. */
function TokenKpis({ totals, previous }: { totals: TokenTotals; previous?: { turns: number } | null }) {
	const input = allInput(totals);
	const turnsDelta = previous ? totals.turns - previous.turns : 0;
	return (
		<div className="kpis">
			<div className="kpi">
				<div className="label">Turns</div>
				<div className="value">{totals.turns.toLocaleString()}</div>
				<div className="hint">
					{totals.activeDays} active day{totals.activeDays === 1 ? "" : "s"}
					{previous && turnsDelta !== 0 ? ` (${turnsDelta > 0 ? "+" : ""}${turnsDelta} vs prior)` : ""}
				</div>
			</div>
			<div className="kpi">
				<div className="label">Tokens in</div>
				<div className="value">{fmtTok(input)}</div>
				<div className="hint">{input > 0 ? ((totals.cacheRead / input) * 100).toFixed(0) : 0}% of input read from cache</div>
			</div>
			<div className="kpi">
				<div className="label">Tokens out</div>
				<div className="value">{fmtTok(totals.output)}</div>
			</div>
		</div>
	);
}

/** The activity chart in its tokens form; a shared server has no money to split by. */
function tokensDetail(tokens: number, turns: number): string {
	return t("{tokens} tokens, {turns}", { tokens: fmtTok(tokens), turns: turnsNote(turns) });
}

/** "incl. upkeep over 6 runs" under a room with background kinds, without money. */
function backgroundKindsTurns(kinds: Record<string, { turns: number }>): string | undefined {
	const parts: string[] = [];
	for (const [kind, words] of Object.entries(BACKGROUND_KIND_WORDS)) {
		const turns = kinds[kind]?.turns ?? 0;
		if (turns > 0) parts.push(plural(turns, "{kind} over {n} run|{kind} over {n} runs", { kind: words }));
	}
	return parts.length ? t("incl. {parts}", { parts: parts.join(", ") }) : undefined;
}

/** The person's own usage, then, for the admin, the company's totals below it. */
function SharedUsage({ admin }: { admin: boolean }) {
	return (
		<div className="dashboard">
			<OwnUsage />
			{admin && <CompanyUsage />}
			{/* What the admin sees, said to the people it is about; the admin's own part shows it. */}
			{!admin && <div className="dash-footer shared-usage-footer">{SHARED_USAGE_FOOTER}</div>}
		</div>
	);
}

function OwnUsage() {
	const [range, setRange] = useState<Range>("all");
	const [model, setModel] = useState("all");
	const [agent, setAgent] = useState("all");
	const [recentOpen, setRecentOpen] = useState(false);
	const [earlierOpen, setEarlierOpen] = useState(false);
	const [agentsExpanded, setAgentsExpanded] = useState(false);
	const [modelsExpanded, setModelsExpanded] = useState(false);
	const { answer, askAgain } = useUsageAnswer<OwnUsagePayload>(`/api/usage/mine?range=${range}&model=${encodeURIComponent(model)}&agent=${encodeURIComponent(agent)}`);

	if (answer.kind === "waiting") return <UsagePlaceholder />;
	if (answer.kind === "refused") return <div className="sub">{SHARED_USAGE_UNREADABLE}</div>;
	if (answer.kind === "failed") return <UsageUnreadable onTryAgain={askAgain} />;
	const data = answer.data;
	if (data.recent.total === 0 && data.model === "all" && data.agent === "all") return <div className="usage-card"><UsageEmpty line={SHARED_USAGE_EMPTY}><ToRooms /></UsageEmpty></div>;

	const totals = data.totals;
	const unit = data.series.kind === "hourly" ? "hour" : "day";
	const allTokens = allInput(totals) + totals.output;
	// A room with no name is gone, or its record can't be read: it is never shown by its id.
	const nameOf = (id: string): string => (id === "hivemind:memory" ? KIND_LABELS.hivemind : data.agentNames[id] ?? SHARED_USAGE_UNAVAILABLE_ROOM);
	const isActiveRoom = (a: OwnUsagePayload["byAgent"][number]): boolean => !a.retired || a.agent === "hivemind:memory";
	const activeRooms = data.byAgent.filter(isActiveRoom);
	const earlierRooms = data.byAgent.filter((a) => !isActiveRoom(a));
	const earlierTokens = earlierRooms.reduce((sum, a) => sum + a.tokens, 0);
	const earlierTurns = earlierRooms.reduce((sum, a) => sum + a.turns, 0);
	// A room that is gone has no door left, only a mark in its place.
	const markOf = (id: string, size: number): ReactNode => id === "hivemind:memory" ? <UsageMark size={size}><BrainIcon /></UsageMark> : data.agentNames[id] ? <RoomDoor id={id} name={data.agentNames[id]} size={size} /> : <UsageMark size={size}><ArchiveIcon /></UsageMark>;
	const roomRow = (a: OwnUsagePayload["byAgent"][number]): BarListRow => ({
		key: a.agent,
		name: nameOf(a.agent),
		mark: markOf(a.agent, 28),
		...(a.agent !== "hivemind:memory" && data.agentNames[a.agent] ? { room: a.agent } : {}),
		tag: a.agent === "hivemind:memory" ? "memory chat" : a.retired && data.agentNames[a.agent] ? "archived" : undefined,
		share: a.tokens,
		detail: tokensDetail(a.tokens, a.turns),
		subDetail: a.agent === "hivemind:memory" ? undefined : backgroundKindsTurns(a.kinds),
	});
	const shown = data.recent.rows.length;

	return (
		<>
			<section className="dash-section">
				<div className="dash-section-head">
					<h2>{rangeTitle(range)}</h2>
					<div className="dash-toggles">
						<ModelSelect models={data.models} value={model} onChange={setModel} />
						<RangeToggle ranges={RANGES} value={range} onChange={setRange} />
					</div>
				</div>
				<TokenKpis totals={totals} previous={data.previous} />
				<div className="chart-grid">
					<div className="chart-block">
						<div className="chart-head">
							<h2>Activity</h2>
							<div className="sub">{unit === "hour" ? "Tokens per hour." : "Tokens per day."}</div>
						</div>
						<TokenChart buckets={data.series.buckets} unit={unit} />
					</div>
					<div className="chart-block">
						<div className="chart-head">
							<h2>Models</h2>
							<div className="sub bar-list-sub">{SHARED_USAGE_MODELS_HINT}</div>
						</div>
						<div className="bar-list">
							<BarList
								rows={data.byModel.map((m) => ({ key: m.id, name: m.label, share: m.tokens, detail: tokensDetail(m.tokens, m.turns) }))}
								shareBase={allTokens}
								selected={model}
								onSelect={(key) => setModel(model === key ? "all" : key)}
								expanded={modelsExpanded}
								onToggleExpanded={() => setModelsExpanded((v) => !v)}
								collapseNoun="models"
							/>
						</div>
					</div>
				</div>
				<div className="chart-grid">
					<div className="chart-block">
						<div className="chart-head">
							<h2>Rhythm</h2>
							<div className="sub">{busiestHour(data.weekHour)}</div>
						</div>
						{totals.turns === 0 ? <div className="chart-empty">No turns recorded yet.</div> : <Rhythm week={data.weekHour} words={turnsNote} />}
					</div>
					<div className="chart-block">
						<div className="chart-head">
							<h2>Rooms</h2>
							<div className="sub bar-list-sub">{SHARED_USAGE_ROOMS_HINT}</div>
						</div>
						<div className="bar-list">
							<BarList
								rows={activeRooms.map(roomRow)}
								shareBase={allTokens}
								selected={agent}
								onSelect={(key) => setAgent(agent === key ? "all" : key)}
								expanded={agentsExpanded}
								onToggleExpanded={() => setAgentsExpanded((v) => !v)}
								collapseNoun="rooms"
								fold={earlierRooms.length > 0 ? {
									label: `Earlier rooms (${earlierRooms.length})`,
									detail: tokensDetail(earlierTokens, earlierTurns),
									share: earlierTokens,
									rows: earlierRooms.map(roomRow),
									open: earlierOpen,
									onToggle: () => setEarlierOpen((v) => !v),
								} : undefined}
							/>
						</div>
					</div>
				</div>
			</section>

			<section className="recent-block" data-open={recentOpen ? "true" : "false"}>
				<button type="button" className="recent-summary" aria-expanded={recentOpen} aria-controls="recent-turns-body" onClick={() => setRecentOpen((v) => !v)}>
					<span className="recent-title">Recent turns</span>
					{agent !== "all" && (
						<span
							className="recent-filter"
							role="button"
							tabIndex={0}
							title="Clear this filter"
							onClick={(e) => { e.stopPropagation(); setAgent("all"); }}
							onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); e.stopPropagation(); setAgent("all"); } }}
						>
							{markOf(agent, 22)} {nameOf(agent)} <CloseIcon size={16} />
						</span>
					)}
					<span className="recent-meta">{shown < data.recent.total ? `Newest ${shown} of ${data.recent.total.toLocaleString()}` : turnsNote(data.recent.total)}</span>
					<span className="recent-toggle" aria-hidden="true"><ChevronDownIcon size={16} /></span>
				</button>
				{recentOpen && (
					<div id="recent-turns-body" className="recent-body recent-tokens">
						<table role="table">
							<thead role="rowgroup">
								<tr role="row">
									<th role="columnheader">When</th>
									<th role="columnheader">Room</th>
									<th role="columnheader">Model</th>
									<th role="columnheader">Kind</th>
									<th role="columnheader">↑ In</th>
									<th role="columnheader">↓ Out</th>
								</tr>
							</thead>
							<tbody role="rowgroup">
								{data.recent.rows.map((r, i) => (
									<tr key={i} role="row">
										<td role="cell">{fmtAgo(r.ts)}</td>
										<td role="cell" className="first"><span className="recent-room">{markOf(r.agent, 22)}<span>{nameOf(r.agent)}</span></span></td>
										<td role="cell" title={modelCellTitle(r)}>{modelCell(r)}</td>
										<td role="cell"><span className="kind-chip">{KIND_LABELS[r.kind ?? "chat"] ?? r.kind}</span></td>
										<td role="cell">{fmtTok(allInput(r))}{cacheWords(r, fmtTok) && <span className="recent-cache-note">({cacheWords(r, fmtTok)})</span>}</td>
										<td role="cell">{fmtTok(r.output)}</td>
									</tr>
								))}
								{shown === 0 && (
									<tr role="row">
										<td role="cell" colSpan={6}>{agent !== "all" ? "No turns for this room." : "No turns yet."}</td>
									</tr>
								)}
							</tbody>
						</table>
					</div>
				)}
			</section>
		</>
	);
}

/** The admin's part: everyone's usage together, by day and by model, up to yesterday. */
function CompanyUsage() {
	const [range, setRange] = useState<CompanyRange>("all");
	const [model, setModel] = useState("all");
	const [modelsExpanded, setModelsExpanded] = useState(false);
	const { answer, askAgain } = useUsageAnswer<CompanyUsagePayload>(`/api/usage?range=${range}&model=${encodeURIComponent(model)}`);
	// No longer the admin: the part goes, and its routes are asked no more.
	if (answer.kind === "refused") return null;
	const data = answer.kind === "shown" ? answer.data : null;
	const allTokens = data ? allInput(data.totals) + data.totals.output : 0;
	// Only the whole log can say there is none: a row with no model counts in the turns but not in the models.
	const noUsage = data !== null && data.range === "all" && data.models.length === 0 && data.totals.turns === 0;

	return (
		<section className="dash-section company-usage">
			<div className="dash-section-head">
				<div>
					<h2 className="company-usage-title">{COMPANY_USAGE_TITLE}</h2>
					<div className="sub">{COMPANY_USAGE_LINE}</div>
				</div>
				{data && !noUsage && (
					<div className="dash-toggles">
						<ModelSelect models={data.models} value={model} onChange={setModel} />
						<RangeToggle ranges={COMPANY_RANGES} value={range} onChange={setRange} />
						<a className="rs-btn rs-btn-sm export-btn" href="/api/usage/export.csv" download title={COMPANY_USAGE_CSV_HOVER}>
							<DownloadIcon size={16} />
							CSV
						</a>
					</div>
				)}
			</div>
			{answer.kind === "waiting" && <UsagePlaceholder cards={["is-half", "is-half"]} />}
			{answer.kind === "failed" && <UsageUnreadable onTryAgain={askAgain} />}
			{noUsage && <div className="usage-card"><UsageEmpty line={COMPANY_USAGE_EMPTY} /></div>}
			{data && !noUsage && (
				<>
					<TokenKpis totals={data.totals} />
					<div className="chart-grid">
						<div className="chart-block">
							<div className="chart-head">
								<h2>{rangeTitle(range)}</h2>
								<div className="sub">Tokens per day.</div>
							</div>
							<TokenChart buckets={data.series.buckets} unit="day" />
						</div>
						<div className="chart-block">
							<div className="chart-head">
								<h2>Models</h2>
								<div className="sub">One entry per model. Select a model to scope this part.</div>
							</div>
							<div className="bar-list">
								<BarList
									rows={data.byModel.map((m) => ({ key: m.id, name: m.label, share: m.tokens, detail: tokensDetail(m.tokens, m.turns) }))}
									shareBase={allTokens}
									selected={model}
									onSelect={(key) => setModel(model === key ? "all" : key)}
									expanded={modelsExpanded}
									onToggleExpanded={() => setModelsExpanded((v) => !v)}
									collapseNoun="models"
								/>
							</div>
						</div>
					</div>
				</>
			)}
		</section>
	);
}
