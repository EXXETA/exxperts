import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { apiFetch } from "../api";
import { appRouteHash } from "../app-route";
import { providerColour, providerGlyph } from "../provider-icons";
import { aisOf, ASK_YOUR_ROOMS, barsOf, counted, GONE, KIND_NAMES, moneyOf, NEAR, periodsOf, rhythmTime, rhythmWords, sharesOf, wholeShares, usageOf, weekOf, within, type AiView, type Bars, type Connected, type Line, type Period, type Plans, type Share, type Sum, type Usage, type UsageAnswer } from "../usage-view";
import { SHARED_USAGE_EMPTY, SHARED_USAGE_UNREADABLE, sumWords } from "../usage-words";
import { onlyLooksHere, useRemoteClientContext } from "../remote-client-context";
import { pollWhileShown } from "../visible-poll";
import { ArchiveIcon, ChevronDownIcon, DownloadIcon, RoomsIcon } from "./icons";
import { useKeptState } from "./kept-state";
import { List, ListRow } from "./list-row";
import { RoomDoor } from "./room-door";
import { RoomMenu } from "./room-menu";
import { countsNothing, limitLevel, MonthlyLimit, useMonthLimits } from "./spending-limit";
import { PaneHeader } from "./pane-header";
import { Rhythm } from "./usage-parts";
import { UnreadLine } from "./unread-line";
import { small, t } from "../words";
import { numberLocale } from "../person-locale";

/** The answer from the server, asked for again while the page is looked at. */
function useUsage(): { usage: Usage | "unreadable" | null; plans: Plans | null; connected: Connected | undefined; hidden: Record<string, number>; again: () => void } {
	const [usage, setUsage] = useKeptState<Usage | "unreadable" | null>("usage", null);
	const [told, setTold] = useKeptState<{ plans: Plans; connected?: Connected; hidden?: Record<string, number> } | null>("usage-plans", null);
	const [tries, setTries] = useState(0);
	useEffect(() => {
		let current = true, asked = 0, seen = "";
		const stop = pollWhileShown(() => {
			const mine = ++asked;
			apiFetch(`/api/usage/sums?seen=${seen}`)
				.then(async (answer): Promise<UsageAnswer | { at: string } | null> => (answer.ok ? await answer.json() : null))
				.then((next) => {
					if (!current || mine !== asked) return;
					// With nothing new, the server answers with how far it has read alone.
					if (next && !("sums" in next)) return;
					seen = next?.at ?? "";
					setUsage(next ? usageOf(next) : "unreadable");
				})
				// Numbers already shown stay through a lost connection; a page with none says so instead of waiting for ever.
				.catch(() => { if (current && mine === asked) setUsage((now) => now ?? "unreadable"); });
			// Without it the page still says what was used here.
			apiFetch("/api/usage/plans").then(async (answer) => (answer.ok ? await answer.json() as { plans: Plans; connected?: Connected; hidden?: Record<string, number> } : null)).catch(() => null).then((next) => { if (current) setTold((now) => next ?? now ?? { plans: {} }); });
		}, 15_000);
		return () => { current = false; stop(); };
	}, [tries]);
	return { usage, plans: told?.plans ?? null, connected: told?.connected, hidden: told?.hidden ?? {}, again: () => { setUsage(null); setTries((now) => now + 1); } };
}

function Logo({ provider, name }: { provider: string; name: string }) {
	const glyph = providerGlyph(provider);
	return <span className="use-logo" style={{ color: providerColour(provider) }} aria-hidden="true">{glyph ? <svg viewBox="0 0 24 24" width={18} height={18}><path d={glyph} fill="currentColor" /></svg> : name.slice(0, 2)}</span>;
}

const Full = ({ used, label }: { used: number; label?: string }) => <span className={`use-full${used >= NEAR ? " is-near" : ""}`} {...(label ? { role: "progressbar", "aria-label": label, "aria-valuemin": 0, "aria-valuemax": 100, "aria-valuenow": Math.floor(used * 100) } : { "aria-hidden": true })}><i style={{ width: `${Math.min(100, used * 100)}%` }} /></span>;

/** The AIs side by side: what needs the person comes first, in orange, and is open already. */
function Tabs({ ais, picked, onPick }: { ais: readonly AiView[]; picked: string; onPick: (key: string) => void }) {
	return (
		<div className="use-tabs" role="group" aria-label="Your AIs">
			{ais.map((ai) => (
				<button key={ai.key} type="button" aria-pressed={ai.key === picked} className={ai.level ? "is-near" : undefined} onClick={() => onPick(ai.key)}>
					<Logo provider={ai.provider} name={ai.name} />
					<span className="use-tab-name">{ai.name}</span>
					<small>{ai.short}</small>
					{ai.part !== undefined && <Full used={ai.level ? Math.max(NEAR, ai.part) : ai.part} />}
				</button>
			))}
		</div>
	);
}

const valueWords = (value: number, of: Line): string => (of.unit === "percent" ? `${Math.floor(value + 1e-6)}%` : sumWords({ cost: value, told: !of.about, unpriced: false, ...(of.upTo ? { guessed: [{ name: "", like: "" }] } : {}) }));

/** How it grew since the limit or the month began, where it is, and where it goes. */
function LineDrawn({ of, near }: { of: Line; near: boolean }) {
	const [at, setAt] = useState<number | null>(null);
	const [lastX, lastY] = of.line.at(-1)!;
	const most = Math.max(...of.line.map(([, value]) => value), of.ahead?.value ?? 0, of.top?.value ?? 0, 0.01) * 1.12;
	const x = (part: number) => part * 720, y = (value: number) => (1 - value / most) * 200, left = (part: number) => `${part * 100}%`, top = (value: number) => `${(1 - value / most) * 100}%`;
	const path = of.line.map(([part, value], i) => `${i ? "L" : "M"}${x(part).toFixed(1)} ${y(value).toFixed(1)}`).join(" ");
	const under = at === null || at > lastX ? null : of.line.reduce((best, one) => (Math.abs(one[0] - at) < Math.abs(best[0] - at) ? one : best));
	const looked = under && under[2] && under !== of.line.at(-1) ? under : null;
	const so = valueWords(lastY, of), then = of.ahead?.says;
	const says = of.full ? `${so} so far, used up around ${of.full.says}` : then === undefined ? `${so} so far` : /^\d/.test(then) ? `${so} so far, about ${then} by ${of.to}` : `${so} so far, ${small(then)} by ${of.to}`;
	const side = (part: number) => (part < 0.16 ? " is-right" : "");
	return (
		<div className={`use-picture${near ? " is-near" : ""}`} role="img" aria-label={says} onPointerMove={(event) => { const box = event.currentTarget.getBoundingClientRect(); setAt((event.clientX - box.left) / box.width); }} onPointerLeave={() => setAt(null)}>
			<svg viewBox="0 0 720 200" preserveAspectRatio="none" aria-hidden="true">
				<path className="use-under" d={`${path} L${x(lastX)} 200 L0 200 Z`} />
				{of.top && <line className="use-top-line" x1={0} x2={720} y1={y(of.top.value)} y2={y(of.top.value)} />}
				{of.full && of.top ? <line className="use-ahead" x1={x(lastX)} y1={y(lastY)} x2={x(of.full.at)} y2={y(of.top.value)} /> : of.ahead !== undefined && <line className="use-ahead" x1={x(lastX)} y1={y(lastY)} x2={720} y2={y(of.ahead.value)} />}
				<path className="use-drawn" d={path} />
			</svg>
			{of.top && <span className="use-tag is-top" style={{ top: top(of.top.value) }}>{of.top.says}</span>}
			{looked ? (
				<>
					<span className="use-dot" style={{ left: left(looked[0]), top: top(looked[1]) }} />
					<span className={`use-tag is-now${side(looked[0])}`} style={{ left: left(looked[0]), top: top(looked[1]) }}>{valueWords(looked[1], of)} <small>{looked[2]}</small></span>
				</>
			) : (
				<>
					<span className="use-dot" style={{ left: left(lastX), top: top(lastY) }} />
					<span className={`use-tag is-now${side(lastX)}`} style={{ left: left(lastX), top: top(lastY) }}>{valueWords(lastY, of)}</span>
				</>
			)}
			{of.full && of.top && <span className={`use-tag is-full${side(of.full.at)}`} style={{ left: left(of.full.at), top: top(of.top.value) }}>{of.full.says}</span>}
			{of.ahead !== undefined && lastX < 0.86 && <span className="use-tag is-end" style={{ top: top(of.ahead.value) }}>{of.ahead.says}</span>}
			<div className="use-axis"><span style={{ left: 0 }}>{of.from}</span>{lastX > 0.16 && lastX < 0.84 && <span className="is-mid" style={{ left: left(lastX) }}>Now</span>}<span style={{ right: 0 }}>{of.to}</span></div>
		</div>
	);
}

/** One day's bar is a block without a scale: bars are drawn once three of them stand beside each other. */
const hasShape = (bars: Bars["bars"]) => bars.filter((bar) => bar.count > 0).length > 2;

/** The answers of each day, or of each month over a longer time. */
function BarsDrawn({ bars, all }: { bars: Bars["bars"]; all: number }) {
	const [at, setAt] = useState<number | null>(null);
	const most = Math.max(1, ...bars.map((bar) => bar.count)), busiest = bars.find((bar) => bar.count === most);
	const tip = at === null ? undefined : bars[at], place = at === null ? 0 : ((at + 0.5) / bars.length) * 100;
	return (
		<div className="use-picture is-bars" role="img" aria-label={busiest?.today ? `${counted(all)}, the most today: ${most}` : `${counted(all)}, the most on ${busiest?.name ?? ""}: ${most}`} onPointerLeave={() => setAt(null)}>
			<div className="use-bars">{bars.map((bar, i) => <span key={bar.start} className={at === i ? "is-shown" : undefined} onPointerEnter={() => setAt(i)}>{bar.count > 0 && <i style={{ height: `${(bar.count / most) * 100}%` }} />}</span>)}</div>
			{tip && tip.count > 0 && <span className="use-tip" style={{ left: `${place}%`, transform: `translateX(-${place}%)` }}><strong>{counted(tip.count)}</strong> {tip.name}</span>}
			<div className="use-axis">{bars.map((bar, i) => {
				if (!bar.short) return null;
				// At the page's edges a name keeps inside; few bars have room to stand over theirs.
				const mid = bars.length < 10 || (i > 1 && i < bars.length - 2);
				return <span key={bar.start} className={mid ? "is-mid" : undefined} style={mid ? { left: `${((i + 0.5) / bars.length) * 100}%` } : i > 1 ? { right: 0 } : { left: `${(i / bars.length) * 100}%` }}>{bar.short}</span>;
			})}</div>
		</div>
	);
}

const LISTED = 6;
type By = "rooms" | "kinds" | "models";
const BY: Record<By, string> = { rooms: "Rooms", kinds: "Kinds of work", models: "Models" };

/** Who used it: by room, by kind of work, or by model. */
function Went({ ai, usage }: { ai: AiView; usage: Usage }) {
	const [by, setBy] = useState<By>("rooms");
	const [whole, setWhole] = useState(false);
	const paid = ai.paid === "use";
	const lists = useMemo((): Record<By, Share[]> => ({
		// A room no longer there counts among the archived and deleted ones.
		rooms: sharesOf(ai.sums, ({ room }) => (room === ASK_YOUR_ROOMS ? { key: room, name: KIND_NAMES.hivemind } : usage.rooms.has(room) ? { key: room, name: usage.rooms.get(room)! } : { key: GONE, name: t("Archived or deleted") }), paid),
		kinds: sharesOf(ai.sums, ({ kind }) => ({ key: kind, name: KIND_NAMES[kind] ?? t("Other") }), paid),
		models: sharesOf(ai.sums, ({ source: { model } }) => (model ? { key: model, name: model } : null), paid),
	}), [ai.sums, usage.rooms, paid]);
	const choices = (Object.keys(BY) as By[]).filter((one) => one === "rooms" || lists[one].length > 1), now = choices.includes(by) ? by : "rooms", list = lists[now];
	if (lists.rooms.length === 0) return null;
	const most = list[0]!.part, shares = wholeShares(list.map((one) => one.part));
	const side = choices.length > 1 && <span className="use-by" role="group" aria-label="Show by">{choices.map((one) => <button key={one} type="button" aria-pressed={one === now} onClick={() => { setBy(one); setWhole(false); }}>{BY[one]}</button>)}</span>;
	const lead = ({ key, name }: Share): ReactNode => (now !== "rooms" ? undefined : key === GONE ? <span className="use-lead"><ArchiveIcon /></span> : key === ASK_YOUR_ROOMS ? <span className="use-lead"><RoomsIcon size={16} /></span> : <RoomDoor id={key} name={name} size={20} />);
	const href = (key: string) => (now !== "rooms" || key === GONE ? undefined : key === ASK_YOUR_ROOMS ? appRouteHash({ screen: "home" }) : appRouteHash({ screen: "room", agentId: key }));
	return (
		<List className={`use-went${list.some((one) => one.money) ? " has-money" : ""}`} label={paid && ai.money.cost > 0 && !ai.money.unpriced ? "Where the money went" : "What used your AI most"} side={side}>
			{(whole ? list : list.slice(0, LISTED)).map((one, at) => (
				<ListRow key={one.key} lead={lead(one)} title={one.name} href={href(one.key)} end={<>
					{list.length > 1 && <span className="use-part" aria-hidden="true"><i style={{ width: `${(one.part / most) * 100}%` }} /></span>}
					{one.money && <span className="use-money">{sumWords(one.money)}</span>}
					{list.length > 1 && <span className="use-share">{one.part < 0.01 ? "<1%" : `${shares[at]}%`}</span>}
				</>} />
			))}
			{list.length > LISTED && <ListRow className="is-quiet" title={whole ? "Show fewer" : `Show all ${list.length}`} onPress={() => setWhole((was) => !was)} />}
		</List>
	);
}

/** When the person works with their rooms, over all AIs. */
function YourRhythm({ usage, period, now }: { usage: Usage; period: Period; now: number }) {
	const time = rhythmTime(period, now), week = useMemo(() => weekOf(usage.sums.filter((sum) => sum.hour >= time.from && sum.hour < time.to)), [usage.sums, time.from, time.to]);
	const words = rhythmWords(week);
	if (!words) return null;
	return (
		<section className="use-section" aria-label="Your rhythm">
			<header className="list-head"><h2>Your rhythm</h2><span className="use-aside">{time.says}, all AIs</span></header>
			<p className="use-said">{words}</p>
			<Rhythm week={week} />
		</section>
	);
}

const roughly = (tokens: number): string => (tokens < 1000 ? String(tokens) : tokens < 999_500 ? `${Math.round(tokens / 1000)}k` : `${(tokens / 1_000_000).toFixed(1)}M`);

/** Behind one press: each AI and model with its counts, and the answers of each day over all of them. */
function AllNumbers({ ais, sums, period, now }: { ais: readonly AiView[]; sums: readonly Sum[]; period: Period; now: number }) {
	const [open, setOpen] = useState(false);
	const rows = !open ? [] : ais.flatMap((ai) => {
		const models = new Map<string, Sum[]>();
		for (const sum of ai.sums) models.set(sum.source.model, [...(models.get(sum.source.model) ?? []), sum]);
		return [...models].map(([model, of]) => ({ key: `${ai.key} ${model}`, ai: ai.name, model, answers: of.reduce((count, sum) => count + sum.answers, 0), tokens: of.reduce((count, sum) => count + sum.tokens, 0), /* A gateway may say what a picture cost, and no tokens. */ spent: of.reduce((all, sum) => all + sum.cost, 0), cost: ai.paid === "use" ? sumWords(moneyOf(of)) : ai.paid === "plan" ? "Included" : "Not known" })).filter((row) => row.tokens > 0 || row.spent > 0).sort((a, b) => b.tokens - a.tokens);
	});
	const answers = rows.reduce((count, row) => count + row.answers, 0), days = open ? barsOf(sums, period, now).bars : [];
	return (
		<section className={`use-section use-numbers${open ? " is-open" : ""}`} aria-label="All numbers">
			<button type="button" className="use-open" aria-expanded={open} onClick={() => setOpen((was) => !was)}>All numbers<ChevronDownIcon size={16} /></button>
			{open && (
				<>
					<p className="use-aside">{!hasShape(days) ? counted(answers) : period.all ? `${counted(answers)}, by month` : `${counted(answers)}, by day`}</p>
					{hasShape(days) && <BarsDrawn bars={days} all={answers} />}
					<div className="use-table"><table>
						<thead><tr><th scope="col">AI</th><th scope="col">Answers</th><th scope="col">Tokens</th><th scope="col">Cost</th></tr></thead>
						<tbody>{rows.map((row) => <tr key={row.key}><th scope="row">{row.model || row.ai}{row.model && <small>{row.ai}</small>}</th><td>{row.answers.toLocaleString(numberLocale())}</td><td>{roughly(row.tokens)}</td><td>{row.cost}</td></tr>)}</tbody>
					</table></div>
				</>
			)}
		</section>
	);
}

/** What was used in the time shown and is not connected any more: one closed line. Each can be taken off it, and what it used stays in every sum. */
function NotConnected({ ais: all, hidden }: { ais: readonly AiView[]; hidden: Record<string, number> }) {
	const [open, setOpen] = useState(false);
	// One taken off just now keeps its row, with the way back, while the page is open.
	const [pressed, setPressed] = useState<Record<string, boolean>>({}), [failed, setFailed] = useState(false);
	const { remote } = useRemoteClientContext();
	const ais = all.filter((ai) => ai.key in pressed || !((hidden[ai.key] ?? 0) > (ai.sums.at(-1)?.hour ?? 0)));
	const hide = async (ai: string, off: boolean): Promise<void> => {
		const saved = await apiFetch("/api/usage/hidden", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ ai, hidden: off }) }).then((answer) => answer.ok, () => false);
		setFailed(!saved);
		if (saved) setPressed((now) => ({ ...now, [ai]: off }));
	};
	if (ais.length === 0) return null;
	return (
		<section className={`use-section use-numbers${open ? " is-open" : ""}`} aria-label="No longer connected">
			<button type="button" className="use-open" aria-expanded={open} onClick={() => setOpen((was) => !was)}><span>No longer connected <small>{ais.filter((ai) => !pressed[ai.key]).length || ""}</small></span><ChevronDownIcon size={16} /></button>
			{open && <ul className="use-gone">{ais.map((ai) => (
				<li key={ai.key}>
					<Logo provider={ai.provider} name={ai.name} />
					<span className="use-tab-name">{ai.name}</span>
					<small>{pressed[ai.key] ? "Off this list, still in your totals" : ai.money.cost > 0 ? `${counted(ai.answers)}, ${sumWords(ai.money).replace(/^[A-Z]/, (first) => first.toLowerCase())}` : counted(ai.answers)}</small>
					{!remote && <button type="button" className="rs-btn rs-btn-sm rs-btn-quiet" aria-label={pressed[ai.key] ? `Put ${ai.name} back` : `Remove ${ai.name} from this list`} onClick={() => void hide(ai.key, !pressed[ai.key])}>{pressed[ai.key] ? "Undo" : "Remove"}</button>}
				</li>
			))}</ul>}
			{open && failed && <p className="use-aside" role="alert">That couldn't be saved. Try again.</p>}
		</section>
	);
}

/** Nothing to show: a line that says why, and the way on. */
const Nothing = ({ line, children }: { line: string; children: ReactNode }) => <div className="use-nothing"><p>{line}</p>{children}</div>;

/** Usage: one AI at a time, how much of it is used and where it goes, then who used it and when. */
export function UsagePage({ onLeave }: { onLeave?: () => void }) {
	const { usage, plans, connected, hidden, again } = useUsage();
	const limits = useMonthLimits();
	const onlyLooks = onlyLooksHere(useRemoteClientContext());
	const [time, setTime] = useState("");
	const [picked, setPicked] = useState<string | null>(null);
	const now = Date.now();
	const level = limitLevel(limits.answer), limit = limits.answer?.state === "ok" ? limits.answer.all.limit : null;
	const minute = Math.floor(now / 60_000);
	const shown = useMemo(() => {
		if (!usage || usage === "unreadable" || !plans) return null;
		const periods = periodsOf(usage, now), period = periods.find((one) => one.key === time) ?? periods[0]!;
		return { periods, period, ais: aisOf(usage, period, plans, { level, all: limit }, now, connected), sums: within(usage.sums, period) };
		// The clock moves the words by the minute.
	}, [usage, plans, connected, time, level, limit, minute]);
	// Their order is settled as the page opens: a tab must not move away from the hand that goes to it.
	const order = useRef<{ time: string; keys: string[] }>({ time: "", keys: [] });
	if (!usage || (usage !== "unreadable" && (!shown || !limits.asked))) return <div className="use-page" aria-busy="true"><PaneHeader title="Usage" /></div>;
	if (!shown || usage === "unreadable") return <div className="use-page"><PaneHeader title="Usage" /><UnreadLine line={SHARED_USAGE_UNREADABLE} onAgain={again} /><MonthlyLimit limits={limits} only="wanted" /></div>;
	const { periods, period, ais: all, sums } = shown;
	// With nothing connected of what was used, the boxes show what there was.
	const here = all.filter((one) => !one.gone), found = here.length > 0 ? here : all, gone = here.length > 0 ? all.filter((one) => one.gone) : [];
	if (order.current.time !== period.key) order.current = { time: period.key, keys: [] };
	const keys = order.current.keys;
	for (const ai of found) if (!keys.includes(ai.key)) keys.push(ai.key);
	const ais = [...found].sort((a, b) => keys.indexOf(a.key) - keys.indexOf(b.key));
	const ai = ais.find((one) => one.key === picked) ?? ais[0];
	const thisMonth = period.now && !period.all, anyPaid = all.some((one) => one.paid === "use");
	return (
		<div className="use-page" onClick={(event) => { if (!event.metaKey && !event.ctrlKey && (event.target as Element).closest('a[href^="#"]')) onLeave?.(); }}>
			<PaneHeader title="Usage" actions={usage.sums.length > 0 && <div className="use-top">
					{periods.length > 1 && <RoomMenu label="Choose the month" face={<>{period.name}<ChevronDownIcon size={16} /></>} items={periods.map((one) => ({ label: one.name, apart: one.all, onPick: () => setTime(one.key) }))} />}
					{!onlyLooks && <a className="rs-btn rs-btn-icon rs-btn-quiet" href="/api/usage/export.csv" download aria-label="Download as a spreadsheet" title="Download as a spreadsheet"><DownloadIcon size={16} /></a>}
				</div>} />
			{!ai ? (
				<>
					{usage.sums.length === 0 ? <Nothing line={SHARED_USAGE_EMPTY}><a className="rs-btn" href={appRouteHash({ screen: "home" })}>Go to your rooms</a></Nothing>
						: <Nothing line={`Nothing used in ${period.name} yet.`}><button type="button" className="rs-btn" onClick={() => setTime(periods[1]?.key ?? "")}>{t("Show {period}", { period: periods[1]?.name ?? "" })}</button></Nothing>}
					{thisMonth && <MonthlyLimit limits={limits} only="wanted" />}
				</>
			) : (
				<>
					{ais.length > 1 && <Tabs ais={ais} picked={ai.key} onPick={setPicked} />}
					<div className="use-answer" key={ai.key}>
						<p className="use-head">{ai.head}</p>
						<p className="use-line">{ai.line}{ai.link && <> <a href={ai.link.href} target="_blank" rel="noreferrer">{ai.link.says}</a></>}</p>
						{ai.picture && (ai.picture.kind === "line" ? <LineDrawn of={ai.picture} near={ai.pressed === true} /> : hasShape(ai.picture.bars) && <BarsDrawn bars={ai.picture.bars} all={ai.answers} />)}
						{ai.fiveHours && <List className="use-five" label={ai.fiveHours.name} quietLabel><ListRow title={ai.fiveHours.name} end={<><Full used={ai.fiveHours.used} label={ai.fiveHours.name} /><span className="use-share">{Math.floor(ai.fiveHours.used * 100)}%</span><span className="use-again">{ai.fiveHours.says}</span></>} /></List>}
					</div>
					{thisMonth && ai.paid === "use" && !countsNothing(limits.answer) && <MonthlyLimit limits={limits} said={ai.line} />}
					<Went key={`${ai.key} ${period.key}`} ai={ai} usage={usage} />
					<YourRhythm usage={usage} period={period} now={now} />
					{thisMonth && !anyPaid && <MonthlyLimit limits={limits} only="wanted" />}
					{thisMonth && ai.paid === "use" && countsNothing(limits.answer) && <MonthlyLimit limits={limits} />}
					{gone.length > 0 && <NotConnected ais={gone} hidden={hidden} />}
					{sums.length > 0 && <AllNumbers ais={[...ais, ...gone]} sums={sums} period={period} now={now} />}
				</>
			)}
		</div>
	);
}
