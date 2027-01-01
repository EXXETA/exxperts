import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { newestFirst, type OfferedModelRow } from "../model-order";
import { distinctModelNames, GATEWAY_PROVIDER_ID_PREFIX, modelDisplayName, undatedTwins } from "../model-names";
import { wayOf } from "../model-way";
import { PHONE_MEDIA } from "../phone-viewport";
import { useModelList } from "./long-model-list";
import { inRoomOf } from "./room-door";
import { fetchKeyRefusals, type KeyRefusal } from "../room-models-api";
import type { ModelsRunIn, RoomModelLock, RoomModelProviderView, RoomModelTask, WebChatModelOption } from "../types";
import { MODELS_RUN_IN_LABEL, MODELS_RUN_IN_LIST_LINE, sharedServerRole, useRemoteClientContext } from "../remote-client-context";

// The model picker of a room's Model pane and of the defaults for new rooms;
// the message box's model control lists the same groups. One list grouped by provider, only providers that are signed in
// or hold a key, in AI setup's order; each model a row with its name.
// Nothing about effort: that is the composer's dial. The trigger names the model, with the provider as a
// muted suffix when more than one provider is ready. The list is portaled to
// the page (the settings dialog scrolls and its backdrop would capture a fixed
// layer), placed under the trigger or above it when the space below is short;
// on a phone it opens as a full-width sheet. A model the caller marks
// unpickable stays in the list, greyed out with its reason, and picks nothing;
// the caller's line then explains it under the list. A provider the caller
// marks (its saved key refused at the last call) has its models muted with the
// mark, still pickable: the mark is the last call's, and the row says so again
// once picked.

export type RoomModelPickerProps = {
	providers: RoomModelProviderView[];
	/** Which list: the models rooms talk with, or the models memory work may use. */
	task: RoomModelTask;
	/** The model the trigger names. */
	value: RoomModelLock | null;
	/** The trigger's text when the value is inherited: the model's name, muted. */
	inherited?: boolean;
	/** Read-only (a remote device that may only read). */
	disabled?: boolean;
	ariaLabel: string;
	/** Models that stay in the list greyed out, each with its reason, keyed `provider/model`. */
	unpickable?: Map<string, string>;
	/** The line under the list while any model is greyed out. */
	unpickableLine?: string;
	/** Providers whose models show muted with a mark ("Key refused") and stay pickable, keyed by provider id. */
	providerMarks?: Map<string, string>;
	/** A room's row: "Default (<name>)" first in the list, which clears the room's own pick; its reason when it cannot be picked, its mark when its provider has one, and its provider's label for where its models run. */
	defaultChoice?: { name: string; provider: string; reason?: string; mark?: string; onPick: () => void };
	/** The trigger's text in place of the value's name and its provider. */
	shown?: string;
	/** Choices that are no model, first in the list. */
	leading?: Array<{ name: string; sub?: string; selected: boolean; onPick: () => void }>;
	/** Opens the list each time it changes (a "Choose another" beside the row). */
	openRequest?: number;
	/** Told each time the list opens (the caller reads the refusals again). */
	onOpen?: () => void;
	onPick: (lock: RoomModelLock) => void;
};

/**
 * Where a provider's models run, beside each of its models in every model menu
 * and beside it in AI setup: only a shared server answers it, so the desktop
 * shows nothing. The short label is for the eye; its sentence is the tooltip
 * and what a screen reader hears.
 */
export function ModelsRunInLabel({ runsIn }: { runsIn: ModelsRunIn | undefined }) {
	if (!runsIn) return null;
	const words = MODELS_RUN_IN_LABEL[runsIn];
	return (
		<span className={`models-run-in models-run-in-${runsIn}`} title={words.line}>
			<span aria-hidden="true">{words.short}</span>
			<span className="sr-only">{words.line}</span>
		</span>
	);
}

/** The tick on the chosen model, in every model menu. */
export function ModelCheckIcon() {
	return (
		<svg className="ui-icon" width={14} height={14} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
			<path d="M3.5 8.4l2.9 2.9 6.1-6.6" />
		</svg>
	);
}

export function lockKey(lock: RoomModelLock): string {
	return `${lock.provider}/${lock.model}`;
}

export type OfferedModelGroup = { provider: RoomModelProviderView; rows: OfferedModelRow[] };

/**
 * The offered models as every model menu lists them: only providers that are
 * signed in or hold a key and offer this task, in AI setup's order, each
 * model under the name that tells it apart from its neighbours. A model that
 * stands there a second time under its release date is left out, unless it is
 * the one in use (`inUse`); a gateway's owner chose each of its models.
 */
export function offeredModelGroups(providers: RoomModelProviderView[], task: RoomModelTask, inUse?: RoomModelLock | null): OfferedModelGroup[] {
	return providers
		.filter((provider) => provider.ready && provider[task].length > 0)
		.map((provider) => {
			const named = (option: WebChatModelOption) => ({ model: option.model, modelLabel: option.label, provider: option.provider });
			const twins = provider.id.startsWith(GATEWAY_PROVIDER_ID_PREFIX) ? [] : undatedTwins(provider[task].map(named));
			const options = provider[task].filter((option, index) => (twins[index] ?? null) === null || (inUse && lockKey(inUse) === lockKey(option)));
			const names = distinctModelNames(options.map(named));
			return { provider, rows: newestFirst(options.map((option, index) => ({ option, name: names[index] }))) };
		});
}

/** What a model list with nothing to offer says, by who may add a model here. */
export function noModelsLine(aiSetupRole: ReturnType<typeof sharedServerRole>): string {
	return aiSetupRole === "member" ? "No models yet. Ask your admin to add one in Settings, AI models." : aiSetupRole === "admin" ? "No models yet. Add an API key or a gateway in Settings, AI models." : "Sign in to an AI provider in Settings, AI models, to choose a model.";
}

/** The line above a model list whose models carry where they run: a member's only, since the admin made the statement. */
export function modelsRunInListLine(aiSetupRole: ReturnType<typeof sharedServerRole>, groups: readonly { provider: Pick<RoomModelProviderView, "runsIn"> }[]): string | null {
	return aiSetupRole === "member" && groups.some(({ provider }) => provider.runsIn) ? MODELS_RUN_IN_LIST_LINE : null;
}

export function RoomModelPicker({ providers, task, value, inherited = false, disabled = false, ariaLabel, unpickable, unpickableLine, providerMarks, defaultChoice, shown, leading, openRequest, onOpen, onPick }: RoomModelPickerProps) {
	const [open, setOpen] = useState(false);
	const [position, setPosition] = useState<{ top?: number; bottom?: number; right: number; room: number } | null>(null);
	const wrapRef = useRef<HTMLDivElement>(null);
	const triggerRef = useRef<HTMLButtonElement>(null);
	const menuRef = useRef<HTMLDivElement>(null);
	const listId = useId();
	// On a shared server nobody signs in, and only the admin adds a model.
	const aiSetupRole = sharedServerRole(useRemoteClientContext());
	const emptyLine = noModelsLine(aiSetupRole);
	const groups = useMemo(() => offeredModelGroups(providers, task, value), [providers, task, value]);
	const listRef = useRef<HTMLDivElement>(null);
	const list = useModelList(groups, value, open, listRef);
	const runsInLine = modelsRunInListLine(aiSetupRole, groups);
	const defaultRow = defaultChoice && groups.find(({ provider }) => provider.id === defaultChoice.provider)?.rows.find(({ name }) => name === defaultChoice.name);
	const defaultWay = defaultRow && list.ways.get(lockKey(defaultRow.option));
	const showProvider = groups.length > 1;
	const valueProvider = value ? providers.find((provider) => provider.id === value.provider) : undefined;
	const valueOption = value && valueProvider ? valueProvider[task].find((option) => option.model === value.model) ?? valueProvider.conversation.find((option) => option.model === value.model) : undefined;
	const valueRow = value ? groups.find((group) => group.provider.id === value.provider)?.rows.find((row) => row.option.model === value.model) : undefined;
	const valueName = value ? valueRow?.name ?? modelDisplayName({ model: value.model, modelLabel: valueOption?.label, provider: value.provider }) : "Choose a model";
	const triggerName = shown ?? valueName;

	function close(returnFocus = true) {
		setOpen(false);
		if (returnFocus) triggerRef.current?.focus();
	}

	// An open menu is portaled out of the control: when the control is switched off (an admin's role taken away) it closes too.
	useEffect(() => {
		if (disabled && open) close(false);
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [disabled]);

	useEffect(() => {
		if (open) onOpen?.();
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [open]);

	useEffect(() => {
		if (openRequest && !disabled) setOpen(true);
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [openRequest]);

	const clearSearch = useRef(list.clearSearch);
	clearSearch.current = list.clearSearch;
	useEffect(() => {
		if (!open) return;
		function onDocMouseDown(e: MouseEvent) {
			const target = e.target as Node;
			if (wrapRef.current?.contains(target) || menuRef.current?.contains(target)) return;
			close(false);
		}
		function onKeyDown(e: KeyboardEvent) {
			if (e.key === "Escape") {
				e.stopPropagation();
				if (!clearSearch.current()) close();
			}
		}
		document.addEventListener("mousedown", onDocMouseDown);
		document.addEventListener("keydown", onKeyDown, true);
		return () => {
			document.removeEventListener("mousedown", onDocMouseDown);
			document.removeEventListener("keydown", onKeyDown, true);
		};
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [open]);

	// Placed from the trigger's live rect, re-measured on scroll, resize and
	// whenever the menu's own size changes (marks that arrive after it opened
	// make it taller), and never taller than the room on its side of the
	// trigger: past that it scrolls inside. Focus lands on the current model.
	// The phone sheet's CSS overrides the placement.
	useLayoutEffect(() => {
		if (!open) return;
		function measure() {
			const menu = menuRef.current;
			const anchor = triggerRef.current;
			if (!menu || !anchor) return;
			const rect = anchor.getBoundingClientRect();
			const below = window.innerHeight - rect.bottom - 12;
			const up = menu.scrollHeight > below && rect.top > below;
			const right = Math.max(8, window.innerWidth - rect.right);
			const room = Math.max(0, Math.floor((up ? rect.top - 12 : below) - 6));
			const next = up ? { bottom: window.innerHeight - rect.top + 6, right, room } : { top: rect.bottom + 6, right, room };
			setPosition((current) => (current && current.top === next.top && current.bottom === next.bottom && current.right === next.right && current.room === next.room ? current : next));
		}
		measure();
		const menu = menuRef.current;
		const resized = typeof ResizeObserver === "function" ? new ResizeObserver(measure) : null;
		if (resized && menu) for (const box of [menu, ...Array.from(menu.children)]) resized.observe(box);
		(menu?.querySelector<HTMLElement>('[aria-selected="true"]') ?? menu?.querySelector<HTMLElement>("[role=option]"))?.focus();
		window.addEventListener("resize", measure);
		window.addEventListener("scroll", measure, true);
		return () => {
			resized?.disconnect();
			window.removeEventListener("resize", measure);
			window.removeEventListener("scroll", measure, true);
		};
	}, [open]);

	// A long list opens on its search once it is in its place (a hidden field takes no focus), but for the phone's sheet,
	// where that would raise the keyboard over it.
	const placed = position !== null;
	useEffect(() => {
		if (open && placed && !window.matchMedia(PHONE_MEDIA).matches) list.searchRef.current?.focus();
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [open, placed]);

	const colours = inRoomOf(open ? wrapRef.current : null, "room-model-menu");
	return (
		<div className="room-model-picker" ref={wrapRef}>
			<button
				type="button"
				ref={triggerRef}
				className={`room-model-pick${inherited ? " inherited" : ""}`}
				aria-label={`${ariaLabel}: ${inherited ? "default, " : ""}${triggerName}`}
				aria-haspopup="listbox"
				aria-expanded={open}
				aria-controls={open ? listId : undefined}
				title={inherited ? ["The default for all rooms", showProvider && valueProvider && wayOf(valueProvider)].filter(Boolean).join(", ") : undefined}
				disabled={disabled}
				onClick={() => (open ? close() : setOpen(true))}
			>
				<span className="room-model-pick-name">{inherited ? valueName : triggerName}</span>
				{showProvider && !inherited && !shown && valueProvider && <span className="room-model-pick-provider">{wayOf(valueProvider)}</span>}
				{!disabled && <span className="disclosure-chevron" aria-hidden="true" />}
			</button>
			{open && createPortal(
				<>
					<div className="room-model-sheet-backdrop" aria-hidden="true" onClick={() => close(false)} />
					<div className={`${colours.className}${list.long ? " is-long" : ""}`} ref={menuRef} style={{ ...colours.style, ...(position ? { top: position.top, bottom: position.bottom, right: position.right, "--room-model-menu-room": `${position.room}px` } as React.CSSProperties : { visibility: "hidden" }) }}>
						{list.search}
						<div className="room-model-menu-list" ref={listRef} role="listbox" id={listId} aria-label={ariaLabel} onKeyDown={list.onListKeyDown}>
						{groups.length === 0 && <p className="room-model-menu-empty">{emptyLine}</p>}
						{runsInLine && <p className="room-model-menu-kicker models-run-in-note">{runsInLine}</p>}
						{defaultChoice && !list.searching && (
							<div className="room-model-menu-group">
								<button
									type="button"
									role="option"
									aria-selected={inherited}
									aria-disabled={defaultChoice.reason ? true : undefined}
									className={`room-model-option${inherited ? " selected" : ""}${defaultChoice.reason ? " unpickable" : defaultChoice.mark ? " marked" : ""}`}
									onClick={() => {
										if (defaultChoice.reason) return;
										close();
										if (!inherited) defaultChoice.onPick();
									}}
								>
									<span className="room-model-option-check">{inherited && <ModelCheckIcon />}</span>
									<span className="room-model-option-main">
										<span className="room-model-option-head">
											<span className="models-run-in-title">
												<span className="room-model-option-name">{`Default (${defaultChoice.name})`}</span>
												{defaultWay && <span className="model-pick-row-way">{defaultWay}</span>}
												<ModelsRunInLabel runsIn={groups.find(({ provider }) => provider.id === defaultChoice.provider)?.provider.runsIn} />
											</span>
										</span>
										{(defaultChoice.reason ?? defaultChoice.mark) && <span className="room-model-option-reason">{defaultChoice.reason ?? defaultChoice.mark}</span>}
									</span>
								</button>
							</div>
						)}
						{leading && !list.searching && (
							<div className="room-model-menu-group">
								{leading.map((choice) => (
									<button type="button" key={choice.name} role="option" aria-selected={choice.selected} className={`room-model-option${choice.selected ? " selected" : ""}`} onClick={() => { close(); if (!choice.selected) choice.onPick(); }}>
										<span className="room-model-option-check">{choice.selected && <ModelCheckIcon />}</span>
										<span className="room-model-option-main">
											<span className="room-model-option-head"><span className="room-model-option-name">{choice.name}</span></span>
											{choice.sub && <span className="room-model-option-reason">{choice.sub}</span>}
										</span>
									</button>
								))}
							</div>
						)}
						{list.nothing && <p className="room-model-menu-empty" role="status">{list.nothing}</p>}
						{list.sections.map((section) => (
							<div key={section.key} className={`room-model-menu-group${groups.length > 1 ? " is-account" : ""}`} role="group" aria-label={section.label}>
								{list.head(section, true)}
								{section.rows.map(({ option, name, provider, way, older }) => {
									const selected = !!value && lockKey(value) === lockKey(option);
									const reason = unpickable?.get(lockKey(option));
									const mark = reason ? undefined : providerMarks?.get(provider.id);
									return (
										<button
											type="button"
											key={lockKey(option)}
											role="option"
											aria-selected={selected}
											aria-disabled={reason ? true : undefined}
											className={`room-model-option${selected ? " selected" : ""}${reason ? " unpickable" : mark ? " marked" : ""}`}
											onClick={() => {
												if (reason) return;
												close();
												if (!selected || inherited) onPick({ provider: option.provider, model: option.model });
											}}
										>
											<span className="room-model-option-check">{selected && !inherited && <ModelCheckIcon />}</span>
											<span className="room-model-option-main">
												<span className="room-model-option-head">
													<span className="models-run-in-title">
														<span className="room-model-option-name">{name}</span>
														{way && <span className="model-pick-row-way">{way}</span>}
														<ModelsRunInLabel runsIn={provider.runsIn} />
													</span>
												</span>
												{(reason ?? mark) && <span className="room-model-option-reason">{reason ?? mark}</span>}
											</span>
										</button>
									);
								})}
								{list.olderRow(section)}
							</div>
						))}
						{unpickableLine && unpickable && unpickable.size > 0 && groups.some(({ rows }) => rows.some(({ option }) => unpickable.has(lockKey(option)))) && <p className="room-model-menu-note">{unpickableLine}</p>}
						</div>
					</div>
				</>,
				document.body,
			)}
		</div>
	);
}

/**
 * The providers whose saved key was refused at the last call, for a picker's
 * marks: read on mount, and again by `refresh` each time a picker opens, so a
 * key saved again elsewhere clears them without a reload. A failed read keeps
 * what was shown, and only the newest read's answer is kept: a slower older
 * one never overwrites it.
 */
export function useKeyRefusals(): { refusals: Map<string, KeyRefusal>; refresh: () => void } {
	const [refusals, setRefusals] = useState<Map<string, KeyRefusal>>(new Map());
	const latest = useRef(0);
	const refresh = useCallback(() => {
		const ask = ++latest.current;
		fetchKeyRefusals().then((next) => { if (ask === latest.current) setRefusals(next); }, () => {});
	}, []);
	useEffect(() => {
		refresh();
		// Unmounted: an answer still on its way is dropped.
		return () => { latest.current += 1; };
	}, [refresh]);
	return { refusals, refresh };
}
