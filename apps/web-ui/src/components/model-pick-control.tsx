import { useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { rememberGone } from "../memory-surface-copy";
import { formatModelWithProvider, modelDisplayName } from "../model-names";
import { wayOf } from "../model-way";
import { fetchConversationModelOptions, fetchRoomModelProviders, type ConversationModelOption, type EffortRung } from "../room-models-api";
import { sharedServerRole, useRemoteClientContext } from "../remote-client-context";
import type { RoomModelLock, RoomModelProviderView, RoomModelTask } from "../types";
import { effortDisplayName, EffortSlider } from "./EffortControl";
import { ChevronDownIcon } from "./icons";
import { containTab } from "./contain-tab";
import { useModelList } from "./long-model-list";
import { inRoomOf } from "./room-door";
import { useStaysInside } from "./stays-inside";
import { useEscapeKey } from "./use-escape-key";
import { lockKey, ModelCheckIcon, ModelsRunInLabel, modelsRunInListLine, noModelsLine, offeredModelGroups } from "./room-model-picker";

/**
 * The mark a model's row carries, from the server's read for the open
 * conversation: none when this conversation switches onto it in place (even
 * when a new conversation would not fit, since an open conversation keeps its
 * own memory snapshot); "new-conversation" when this conversation is too long
 * for it but a new one fits; "too-small" when neither fits. Where Remember is
 * gone the chat is one continuous chat that the switch shortens first, so that
 * row carries none and is picked like any other.
 * A model the read does not name carries none: the switch route checks it
 * again and refuses with its own sentence.
 */
export type ModelMark = "none" | "new-conversation" | "too-small";

export function modelMarkOf(option: Pick<ConversationModelOption, "fits" | "freshFits"> | undefined, oneChat: boolean): ModelMark {
	if (!option || option.fits) return "none";
	if (!option.freshFits) return "too-small";
	return oneChat ? "none" : "new-conversation";
}

/** A too-small model's reason: the row's hover text only, never a line in the list. */
export const TOO_SMALL_REASON = "Too small for this room: even a new conversation here does not fit in its context window.";

/** While a pick the chat doesn't fit is on its way: the room shortens the chat for the picked model before it switches. */
export function gettingReadyLine(modelName: string): string {
	return `Getting the chat ready for ${modelName}…`;
}

/** A row whose click does nothing: greyed, with its reason on hover and its word on the row. */
function heldBack(mark: ModelMark): boolean {
	return mark === "too-small";
}

type EffortState = { level: string; ladder: EffortRung[] };

/**
 * What the panel last read: the offered models (names and groups) and how
 * the open conversation stands against each. A refresh that fails after a
 * good read keeps that list and says so, with Try again.
 */
type PanelRead =
	| { state: "loading" }
	| { state: "failed"; message: string }
	| { state: "ready"; providers: RoomModelProviderView[]; options: ConversationModelOption[]; refreshFailed?: string };

export type ModelPickControlProps = {
	/** Under the message box on wider screens; under the room's name in the phone's header, where the panel is a bottom sheet. */
	placement: "row" | "header";
	agentId?: string;
	conversationId?: string;
	/** Where no conversation is: the models to choose from and how hard each thinks, read by whoever shows the control. */
	given?: { providers: RoomModelProviderView[]; options: ConversationModelOption[] };
	/** Which of a provider's models are offered. */
	task?: RoomModelTask;
	/** A line over the models. */
	note?: string;
	open: boolean;
	onOpenChange: (open: boolean) => void;
	/** The model the open conversation runs on. */
	current: RoomModelLock & { label?: string };
	/** The server's name for the model the conversation runs, used until the providers list names it. */
	currentName?: string;
	/** A pick not yet confirmed by the room: shown as the conversation's model until the switch lands or is refused, with the level set on its dial meanwhile. */
	held: (RoomModelLock & { level?: string }) | null;
	/** The conversation's effort on the model it runs, as the room's socket reports it. */
	effort: EffortState | null;
	/** The effort travels on the room's socket; the model pick does not. */
	effortDisabled: boolean;
	/** Shown, never changed: the model and effort read as text, for someone whose role in a shared room changes neither. */
	readOnly?: boolean;
	/** Without the small arrow, among other plain words. */
	plain?: boolean;
	/** `readyingFor`: the picked model's name, when the chat doesn't fit it yet and the room readies it before the switch. */
	onPick: (lock: RoomModelLock, readyingFor?: string) => void;
	onEffort: (level: string) => void;
	/** A model this conversation is too long for: the window that remembers and switches. */
	onTooLong: (lock: RoomModelLock, name: string) => void;
	/** The chat is being shortened: once that ends, what fits has changed, so an open panel reads its models again. */
	shortening?: boolean;
};

/** The panel's two views: the effort with the model's name, and the models behind that name. */
type PanelView = "effort" | "models";

function ChevronIcon({ towards }: { towards: "left" | "right" }) {
	return (
		<svg className="ui-icon" width={14} height={14} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
			<path d={towards === "right" ? "M6.4 3.8L10.6 8l-4.2 4.2" : "M9.6 3.8L5.4 8l4.2 4.2"} />
		</svg>
	);
}

/** Which models last said their way, so that a room's button doesn't change its name once its list is read. */
let waysLastRead: ReadonlyMap<string, string> = new Map();

/** "Opus 5.5": who else has an Opus. A name that is a version alone stays whole. */
const shortName = (name: string) => name.replace(/^Claude (?=\p{L})/u, "");

/** An effort worth a slider: two rungs or more. */
function withRungs(effort: EffortState | null | undefined): EffortState | null {
	return effort && effort.ladder.length >= 2 ? effort : null;
}

/** What the control says of a model: its name, and its level where it has more than one. */
export function modelPickWords(name: string, given: EffortState | null | undefined): { name: string; level: string | null } {
	const effort = withRungs(given);
	return {
		name: shortName(name),
		level: effort && effortDisplayName(effort.ladder.find((rung) => rung.level === effort.level)?.label ?? effort.level),
	};
}

/** The control as it stands closed; a room's frame draws it too (frame-marks.tsx). */
export function ModelPickFace({ name, level, plain = false }: ReturnType<typeof modelPickWords> & { /** Without the arrow. */ plain?: boolean }) {
	return (
		<>
			<span className="model-pick-trigger-name">{name}</span>
			{level && <span className="model-pick-trigger-level">{level}</span>}
			{!plain && <ChevronDownIcon size={12} />}
		</>
	);
}

/**
 * The conversation's model and effort: a quiet control with the model's name
 * and its level ("Opus 5.5 Medium"; the name alone for a model with one rung),
 * and its panel in two views. The effort view: a dial over the model's rungs,
 * the level's name under its hub, then one row with the model's name and, where
 * several are connected, its account. That row turns the panel into the models
 * view: the accounts, each with its models under its name as Room settings has
 * them, a check on the one in use and the mark the server's read gives it. A
 * pick goes back to the dial, which is then the picked model's. A model with
 * one rung has no effort view.
 */
export function ModelPickControl({ placement, agentId = "", conversationId = "", given, task = "conversation", note, open, onOpenChange, current, currentName, held, effort, effortDisabled, onPick, onEffort, onTooLong, readOnly = false, plain = false, shortening = false }: ModelPickControlProps) {
	const [ownRead, setRead] = useState<PanelRead>({ state: "loading" });
	const read: PanelRead = given ? { state: "ready", ...given } : ownRead;
	const [readAsk, setReadAsk] = useState(0);
	// The effort the slider's thumb is being dragged over, so the title follows it.
	const [previewLevel, setPreviewLevel] = useState<string | null>(null);
	const [view, setView] = useState<PanelView>("effort");
	// Where focus goes once a view change has drawn: into the list, or back to the model's name.
	const focusAfterView = useRef<"list" | "name" | null>(null);
	const rootRef = useRef<HTMLDivElement | null>(null);
	const triggerRef = useRef<HTMLButtonElement | null>(null);
	const panelRef = useRef<HTMLDivElement | null>(null);
	useStaysInside(panelRef, open && placement === "row", ".composer, .memory-ask-box");
	const sliderRef = useRef<HTMLDivElement | null>(null);
	const backdropRef = useRef<HTMLDivElement | null>(null);
	const listRef = useRef<HTMLDivElement | null>(null);
	const modelNameRef = useRef<HTMLButtonElement | null>(null);
	const backRef = useRef<HTMLButtonElement | null>(null);
	const remoteContext = useRemoteClientContext();
	const aiSetupRole = sharedServerRole(remoteContext);

	// Read on mount for the control's names, and again on every open, so a
	// provider signed in meanwhile and the conversation's new length show
	// without a reload, and while open once a shortening ends, which changes
	// what fits. Closing reads nothing: what it would bring shows nowhere.
	// A read belongs to its conversation: another conversation (the new one
	// after Remember) never shows the last one's fits, not even when its own
	// read fails.
	const readFor = useRef<string | null>(null);
	useEffect(() => {
		if (given) return;
		const key = `${agentId}\n${conversationId}`;
		if (!open && readFor.current === key) return;
		if (readFor.current !== null && readFor.current !== key) setRead({ state: "loading" });
		readFor.current = key;
		let cancelled = false;
		Promise.all([fetchRoomModelProviders(), fetchConversationModelOptions(agentId, conversationId)]).then(
			([providers, options]) => { if (!cancelled) setRead({ state: "ready", providers, options }); },
			(e) => {
				if (cancelled) return;
				const message = (e as Error).message;
				setRead((last) => (last.state === "ready" ? { ...last, refreshFailed: message } : { state: "failed", message }));
			},
		);
		return () => { cancelled = true; };
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [agentId, conversationId, open, readAsk, shortening]);

	const offered = read.state === "ready" ? read.providers : null;
	const groups = useMemo(() => (offered ? offeredModelGroups(offered, task, current) : []), [offered, task, current.provider, current.model]);
	const options = read.state === "ready" ? read.options : [];
	const optionOf = (lock: RoomModelLock) => options.find((option) => lockKey(option) === lockKey(lock));
	const rowOf = (lock: RoomModelLock) => groups.find((group) => group.provider.id === lock.provider)?.rows.find((row) => row.option.model === lock.model);
	const chosen = held ?? current;
	const chosenKey = lockKey(chosen);
	const chosenOffered = Boolean(rowOf(chosen));
	const chosenAccount = groups.length > 1 ? groups.find((group) => group.provider.id === chosen.provider)?.provider : undefined;
	const list = useModelList(groups, chosen, open, listRef);
	if (offered) waysLastRead = list.ways;
	const chosenWay = waysLastRead.get(chosenKey);
	const chosenName = rowOf(chosen)?.name ?? (!held && currentName ? currentName : undefined) ?? modelDisplayName({ model: chosen.model, modelLabel: held ? undefined : current.label, provider: chosen.provider });
	// A held pick shows the level set on its dial, else the conversation's
	// effort as the picked model would run it, from the server's read; the
	// model in use shows what its socket reports, and the read until the socket has.
	const heldEffort = held && optionOf(held)?.effort;
	const shownEffort = withRungs(held ? heldEffort && { ...heldEffort, level: held.level ?? heldEffort.level } : effort ?? optionOf(current)?.effort);
	const effortWordOf = (level: string) => effortDisplayName(shownEffort?.ladder.find((rung) => rung.level === level)?.label ?? level);
	const effortWord = shownEffort ? effortWordOf(shownEffort.level) : null;
	const titleWord = shownEffort ? effortWordOf(previewLevel ?? shownEffort.level) : null;
	// A model with one rung (or no effort read yet) has nothing to set: the panel is the models alone.
	const shownView: PanelView = shownEffort ? view : "models";
	const backToEffortView = shownView === "models" && shownEffort !== null;

	function close(returnFocus: boolean): void {
		if (returnFocus) triggerRef.current?.focus();
		onOpenChange(false);
	}

	function showModels(): void {
		focusAfterView.current = "list";
		setView("models");
	}
	function showEffort(): void {
		focusAfterView.current = "name";
		setView("effort");
	}

	useEffect(() => {
		if (!open) return;
		function onPointerDown(event: PointerEvent) {
			const target = event.target as Node;
			if (rootRef.current?.contains(target) || panelRef.current?.contains(target)) return;
			// The phone's backdrop closes a modal sheet, so focus goes back to the
			// header control: after the tap's own mousedown, which lands once the
			// sheet is gone and would otherwise take the focus to the page.
			if (target === backdropRef.current) { close(false); window.setTimeout(() => triggerRef.current?.focus(), 0); return; }
			close(false);
		}
		document.addEventListener("pointerdown", onPointerDown);
		return () => document.removeEventListener("pointerdown", onPointerDown);
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [open]);
	// Escape steps back from the models to the effort view, then closes; as the top layer only.
	useEscapeKey(() => (list.clearSearch() ? undefined : backToEffortView ? showEffort() : close(true)), open);

	// The slider, or the model's name while the slider is off.
	function focusDial(): void {
		((effortDisabled ? null : sliderRef.current) ?? modelNameRef.current ?? panelRef.current)?.focus();
	}

	// The search of a long list, but for the phone, where it would raise the keyboard over the list; else the model in
	// use, else the first model; while the list still loads, the
	// back arrow, or the panel itself, so the keys never stay behind the phone's sheet.
	function focusList(): void {
		const panel = panelRef.current;
		if (placement === "row" && list.searchRef.current) return list.searchRef.current.focus();
		(panel?.querySelector<HTMLElement>('[role="option"][aria-selected="true"]') ?? panel?.querySelector<HTMLElement>('[role="option"], [data-list-stop]') ?? backRef.current ?? panel)?.focus();
	}

	// Every open starts on the effort view, focus on the slider (on the model's
	// name while the slider is off), or on the models alone for a one-rung
	// model. A model in use that is no longer offered opens on the models: the
	// person came to choose another.
	useEffect(() => {
		if (!open) { setView("effort"); focusAfterView.current = null; return; }
		if (shownView === "effort" && read.state === "ready" && !chosenOffered) { showModels(); return; }
		if (shownView === "effort") focusDial();
		else focusList();
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [open]);

	// The list may still be loading as the panel opens: it turns to the models as soon as it can tell that the one in use is gone.
	useEffect(() => {
		if (open && read.state === "ready" && !chosenOffered && shownView === "effort") showModels();
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [read.state]);

	// A change of the view drawn moves focus once it has drawn: into the list
	// on the way in, back to the model's name on the way out. It follows the
	// view drawn, not the one stored: a pick from a one-rung model's list
	// draws the effort view without the stored view changing. A view that
	// changed by itself (the effort read arriving) takes focus only when the
	// focused element went with the old one.
	useEffect(() => {
		const pending = focusAfterView.current;
		focusAfterView.current = null;
		if (!open) return;
		const lost = !panelRef.current?.contains(document.activeElement);
		const target = pending ?? (lost ? (shownView === "effort" ? "name" : "list") : null);
		if (target === "list") focusList();
		else if (target === "name") (modelNameRef.current ?? panelRef.current)?.focus();
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [shownView]);

	// The dial is the chosen model's: another model gets a new slider, so a drag
	// begun on the last one (a pick refused under the pointer) ends there and
	// reaches no model. Nor does a drag left mid-way outlive the panel.
	useEffect(() => { setPreviewLevel(null); }, [open, chosenKey]);
	useEffect(() => {
		if (open && shownView === "effort" && !panelRef.current?.contains(document.activeElement)) focusDial();
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [chosenKey]);

	// Try again goes away as the read starts: focus waits on the panel, so the
	// keys never fall behind the phone's sheet, and moves on once the read settles.
	const focusAfterRead = useRef(false);
	useEffect(() => {
		if (!focusAfterRead.current || read.state === "loading") return;
		focusAfterRead.current = false;
		if (!open || document.activeElement !== panelRef.current) return;
		if (shownView === "effort") (modelNameRef.current ?? panelRef.current)?.focus();
		else focusList();
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [read]);
	const tryAgain = (
		<button className="rs-btn" type="button" onClick={() => {
			focusAfterRead.current = true;
			panelRef.current?.focus();
			if (read.state === "failed") setRead({ state: "loading" });
			setReadAsk((ask) => ask + 1);
		}}>Try again</button>
	);
	const chosenSection = list.sections.findIndex(({ rows }) => rows.some(({ option }) => lockKey(option) === chosenKey));
	const tabOnChosen = chosenSection >= 0;
	const tabSection = tabOnChosen ? chosenSection : list.sections.findIndex(({ rows }) => rows.length > 0);
	const runsInLine = modelsRunInListLine(aiSetupRole, groups);
	const listBody: ReactNode = read.state === "loading"
		? <p className="model-pick-list-note" role="status">Loading models…</p>
		: read.state === "failed"
		? <div className="room-model-error model-pick-list-note" role="alert">{read.message}{" "}{tryAgain}</div>
		: [read.refreshFailed && (
			<div key="refresh-failed" className="room-model-error model-pick-list-note" role="alert">{read.refreshFailed}{" "}{tryAgain}</div>
		), runsInLine && <p key="runs-in" className="room-model-menu-kicker models-run-in-note">{runsInLine}</p>, note && groups.length > 0 && !list.searching && <p key="note" className="model-pick-list-note">{note}</p>, ...(groups.length === 0 ? [<p key="no-models" className="model-pick-list-note">{noModelsLine(aiSetupRole)}</p>] : list.nothing ? [<p key="nothing" className="model-pick-list-note" role="status">{list.nothing}</p>] : list.sections.map((section, at) => (
			<div key={section.key} className={`model-pick-group${groups.length > 1 ? " is-account" : ""}`} role="group" aria-label={section.label}>
				{list.head(section, at === 0 && tabSection < 0)}
				{section.rows.map(({ option, name, provider, way, older }, index) => {
					const key = lockKey(option);
					const selected = chosenKey === key;
					const saidName = formatModelWithProvider(name, list.ways.get(key));
					// The list keeps one tab stop: the model in use, or the first row when it is not among them.
					const tabStop = at === tabSection && (tabOnChosen ? selected : index === 0);
					// The model the conversation runs on needs no fit check: picking it
					// while another pick waits only takes that pick back.
					const mark: ModelMark = selected || lockKey(current) === key ? "none" : modelMarkOf(optionOf(option), rememberGone(remoteContext));
					// After a pick the effort view shows the model picked: its own rungs
					// from the read, or the socket's when the pick takes a held one back.
					const pickedEffort = withRungs(lockKey(current) === key ? effort ?? optionOf(option)?.effort : optionOf(option)?.effort);
					return (
						<button
							key={key}
							type="button"
							role="option"
							aria-selected={selected}
							aria-disabled={heldBack(mark) || undefined}
							tabIndex={tabStop ? 0 : -1}
							className={`model-pick-row${selected ? " is-current" : ""}${mark === "none" ? "" : " is-greyed"}`}
							title={mark === "too-small" ? TOO_SMALL_REASON : undefined}
							onClick={(e) => {
								// On a shared server the list can open over the button that opened it, such as a notice's "Choose another model":
								// the second click of a double click lands on a row the person never chose, so only a first click picks.
								if (aiSetupRole !== null && e.detail > 1) return;
								if (heldBack(mark)) return;
								if (mark === "new-conversation") { close(true); onTooLong({ provider: option.provider, model: option.model }, saidName); return; }
								// The model in use is picked again too: an empty conversation keeps it then. A held pick picked again needs nothing.
								if (!selected || lockKey(current) === key) onPick({ provider: option.provider, model: option.model }, optionOf(option)?.fits === false ? saidName : undefined);
								// Back to the effort view of the model picked; one with a single rung has none, so the panel closes.
								if (pickedEffort) showEffort();
								else close(true);
							}}
						>
							<span className="model-pick-check">{selected && <ModelCheckIcon />}</span>
							<span className="models-run-in-title">
								<span className="model-pick-row-name">{name}</span>
								{way && <span className="model-pick-row-way">{way}</span>}
								<ModelsRunInLabel runsIn={provider.runsIn} />
							</span>
							{mark !== "none" && <span className="model-pick-row-end"><span className="model-pick-row-hint">{mark === "too-small" ? "Too small" : "New conversation"}</span></span>}
						</button>
					);
				})}
				{list.olderRow(section)}
			</div>
		)))];

	const panelBody = shownView === "effort" && shownEffort && titleWord ? (
		<div className="model-pick-effort">
			{/* The slider's own name says it to a screen reader. */}
			<div className="model-pick-effort-dial">
				{/* Drawn under the dial's hub; it follows a drag before the slider's value does.
				    It takes a press itself, so a press on the word never reaches the dial, and
				    keeps the focus where it was (on the slider). */}
				<p className="model-pick-effort-title" onMouseDown={(event) => event.preventDefault()}>{titleWord}</p>
				<EffortSlider key={chosenKey} level={shownEffort.level} ladder={shownEffort.ladder} disabled={effortDisabled} onSelect={onEffort} onPreview={setPreviewLevel} sliderRef={sliderRef} />
			</div>
			<button ref={modelNameRef} type="button" className="model-pick-effort-model" aria-label={`Models: ${formatModelWithProvider(chosenName, chosenWay)}`} onClick={showModels}>
				<span className="model-pick-effort-model-name">{chosenName}</span>
				{chosenAccount && <span className="model-pick-effort-model-way">{wayOf(chosenAccount)}</span>}
				<ChevronIcon towards="right" />
			</button>
		</div>
	) : (
		<>
			<div className="model-pick-list-head">
				{shownEffort && (
					<button ref={backRef} type="button" className="model-pick-back" aria-label="Back" onClick={showEffort}>
						<ChevronIcon towards="left" />
					</button>
				)}
				<span className="model-pick-list-title">Models</span>
			</div>
			{list.search}
			<div className={`model-pick-list${list.long ? " is-long" : ""}`} role="listbox" aria-label="Models" ref={listRef} onKeyDown={list.onListKeyDown}>{listBody}</div>
		</>
	);

	const chosenSaid = formatModelWithProvider(chosenName, chosenWay);
	const triggerLabel = effortWord ? `Model and effort: ${chosenSaid} ${effortWord}` : `Model: ${chosenSaid}`;
	// Tab stays inside the panel on both placements: it moves between the
	// slider and the model's name, and between the list and Back.
	const keepTab = (event: ReactKeyboardEvent) => containTab(event, panelRef.current);
	const words = modelPickWords(chosenName, shownEffort);
	if (readOnly) {
		return (
			<div className={`model-pick-control model-pick-in-${placement}`}>
				<span className="model-pick-trigger model-pick-trigger-static" title={triggerLabel}>
					<ModelPickFace {...words} plain />
				</span>
			</div>
		);
	}
	return (
		<div className={`model-pick-control model-pick-in-${placement}`} ref={rootRef}>
			<button
				ref={triggerRef}
				type="button"
				className="model-pick-trigger"
				aria-label={triggerLabel}
				title={triggerLabel}
				aria-haspopup="dialog"
				aria-expanded={open}
				onClick={() => (open ? close(false) : onOpenChange(true))}
			>
				<ModelPickFace {...words} plain={plain} />
			</button>
			{open && placement === "row" && (
				<div className="model-pick-panel" role="dialog" aria-label="Model and effort" ref={panelRef} tabIndex={-1} onKeyDown={keepTab}>{panelBody}</div>
			)}
			{open && placement === "header" && createPortal(
				<>
					<div className="model-pick-sheet-backdrop" aria-hidden="true" ref={backdropRef} />
					{/* The phone's sheet covers the room, so it is modal: closing gives focus back to the header control. */}
					<div {...inRoomOf(rootRef.current, "model-pick-panel model-pick-sheet")} role="dialog" aria-modal="true" aria-label="Model and effort" ref={panelRef} tabIndex={-1} onKeyDown={keepTab}>
						{panelBody}
					</div>
				</>,
				document.body,
			)}
		</div>
	);
}
