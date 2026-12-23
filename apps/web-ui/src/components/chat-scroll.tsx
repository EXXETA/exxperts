import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { MutableRefObject, ReactNode, Ref, RefObject } from "react";

// How a chat's list of messages scrolls: it follows the answer being written, stays where the reader went, keeps room
// under a message just sent, and offers the way back to the newest. A room's chat (in-room-chat.tsx) and Home's chat
// (memory-ask.tsx) both scroll by it. Each draws its own messages inside ChatMessages, a turn at a time: a
// `.transcript-turn` per message the person sent with what answers it, the one sent last marked `reserved` while this
// keeps room under it.

/**
 * Following the answer is decided by the reader's gestures, not by position
 * math (the tail of a trackpad gesture used to count as a move down, and a
 * near-bottom threshold then pulled the reader back). A gesture up (wheel,
 * touch, PageUp/ArrowUp/Home, a scrollbar drag) stops following at once,
 * wherever the view is; a wheel up only where the chat overflows, so a
 * wheel on a short chat does not leave the answer growing out of sight.
 * Following resumes when the reader reaches the true bottom themselves
 * (within this distance) or clicks the pill; or when a scroll down driven by
 * a downward wheel, finger or key, or by the scroll bar (a scroll with no
 * wheel or finger behind it), lands within FOLLOW_CATCH_BOTTOM_PX of a
 * bottom that keeps moving away, with no gesture up in the last
 * UP_GESTURE_QUIET_MS (that rules out a gesture's tail). After Send the
 * message glides to the top of the view and the view stays there while the
 * answer grows below it: only the reader's own scroll to the end, or the
 * pill, starts following.
 */
const FOLLOW_RESUME_BOTTOM_PX = 2;
const FOLLOW_CATCH_BOTTOM_PX = 24;
const UP_GESTURE_QUIET_MS = 300;
/** A scroll this soon after a wheel or touch event belongs to that gesture. */
const GESTURE_SCROLL_WINDOW_MS = 100;
/** A scroll this soon after the app wrote scrollTop is the app's own. */
const PROGRAMMATIC_SCROLL_WINDOW_MS = 50;
/**
 * A smooth programmatic scroll is the page's own until it lands on its
 * target; this caps one that never lands. A long glide runs well past half a
 * second, and its last steps reach the bottom: read as the reader's, they
 * would start following.
 */
const SMOOTH_SCROLL_MAX_MS = 2000;

function bottomDistance(el: HTMLElement): number {
	return el.scrollHeight - el.scrollTop - el.clientHeight;
}

/**
 * The newest thing the reader could read: the last row of the last turn
 * (the thinking row aside), measured at its message body when it has one so
 * the time row under a message never counts. For a fresh send with no answer
 * yet that is the user's own bubble; while an answer streams it is the
 * growing reply. Empty reserved space below it is never content.
 */
function newestContent(el: HTMLElement): Element | null {
	const turns = el.querySelectorAll(":scope > .transcript-turn");
	const scope = turns.length > 0 ? turns[turns.length - 1] : el;
	let row = scope.lastElementChild;
	while (row && row.classList.contains("thinking-row")) row = row.previousElementSibling;
	if (!row) return null;
	const bodies = row.querySelectorAll(".bubble");
	return bodies.length > 0 ? bodies[bodies.length - 1] : row;
}

/**
 * The pill shows while not following once the newest content has gone past
 * the box's visible bottom edge; one rect pair per call. The pill's fade only
 * exists while the pill does, so a line still above the edge is fully
 * readable; the half pixel only absorbs subpixel rounding.
 */
function shouldShowJumpToLatest(el: HTMLElement, empty: boolean): boolean {
	if (empty) return false;
	const newest = newestContent(el);
	if (!newest) return false;
	return newest.getBoundingClientRect().bottom - el.getBoundingClientRect().bottom > 0.5;
}

function prefersReducedMotion(): boolean {
	return typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

export function assignRef<T>(ref: Ref<T> | undefined, value: T | null): void {
	if (!ref) return;
	if (typeof ref === "function") {
		ref(value);
		return;
	}
	(ref as MutableRefObject<T | null>).current = value;
}

/**
 * Sizes the sent message's reserved turn so the glide to the bottom stops
 * with the bottom of what sits above the message (an answer's copy row, a
 * failure line, a steps card) at the box's top edge, whatever gap that item
 * keeps. At the box's top padding alone it would stop with the bottom of that
 * item showing under the header, since items sit closer together than the
 * padding. Measured on the turn's first layout, before any lift is set.
 */
function fitReservedTurn(box: HTMLElement): void {
	const turn = box.querySelector<HTMLElement>(":scope > .transcript-turn.reserved");
	const above = turn?.previousElementSibling;
	if (!turn || !above) return;
	// A scroll position is whole pixels and the browser rounds a fractional
	// scroll range to the nearest one, so the stop is the position that brings
	// the bottom of the item above to the top edge, rounded up, and the lift
	// makes the range reach just under half a pixel past it: it still rounds
	// to the stop when what is above settles by under a pixel after the send
	// (the end of a steps card's fold). Worked out from the boxes' positions:
	// the box's scroll sizes are rounded too.
	const edges = box.getBoundingClientRect();
	const paddingBottom = Number.parseFloat(getComputedStyle(box).paddingBottom) || 0;
	const stop = Math.ceil(box.scrollTop + above.getBoundingClientRect().bottom - edges.top - 0.001);
	const lift = edges.bottom + (stop - box.scrollTop) - turn.getBoundingClientRect().bottom - paddingBottom + 31 / 64;
	turn.style.setProperty("--reserved-turn-lift", `${lift}px`);
}

/** One message of the list, as the scroll reads it: the person's own (`user`) is a question, unless it steered an answer. */
export interface ScrollItem {
	id: string;
	kind: string;
	steered?: boolean;
}

export interface ChatScrollOptions {
	/** The list, oldest first. An item keeps its identity while it stays: a new first item is a new list. */
	items: readonly ScrollItem[];
	/** An answer is being written. */
	busy: boolean;
	empty: boolean;
	/** The newest item is a message another person sent: it never pulls the reader down. */
	othersNewest?: boolean;
	/** Parts of the chat drawn above the list: the next is asked for near the top, and the view stays put as one lands. */
	earlier?: { parts: readonly { items: readonly unknown[] }[]; more: boolean; onLoad: () => void };
	/** The dock above the box shrinks the list from below as it grows; the column keeps its height for the box's notices. */
	dock?: { el: RefObject<HTMLDivElement | null>; column: RefObject<HTMLElement | null>; shown: boolean };
	/** What else changes the list's height while its items stay: the view follows each change. */
	watch?: readonly unknown[];
	/** Also handed the list's element. */
	listRef?: Ref<HTMLDivElement>;
}

export interface ChatScroll {
	/** The list's element: give it to ChatMessages. */
	ref: (node: HTMLDivElement | null) => void;
	onScroll: () => void;
	showJumpToLatest: boolean;
	jumpToLatest: () => void;
	/** The message just sent, whose turn keeps room under it: its turn carries `reserved`. */
	reservedTurnId: string | null;
}

export function useChatScroll({ items, busy, empty, othersNewest = false, earlier, dock, watch = [], listRef }: ChatScrollOptions): ChatScroll {
	const messagesElRef = useRef<HTMLDivElement | null>(null);
	const autoFollowRef = useRef(true);
	const lastItemIdRef = useRef<string | null>(null);
	const lastScrollTopRef = useRef(0);
	const prevItemsRef = useRef<readonly ScrollItem[]>(items);
	// The list on screen, by its first item, and its newest question as it opened; none once the view has gone to it.
	const openedRef = useRef<{ list?: string; asked?: string }>({});
	// The turn the user just sent. Kept until the next send so a short answer
	// never snaps the view back when the turn ends.
	const [reservedTurnId, setReservedTurnId] = useState<string | null>(null);
	// A smooth programmatic scroll (the send, a pill click) is running until
	// this time: the per-tick bottom pin must not cut it short.
	const smoothScrollUntilRef = useRef(0);
	// Where that smooth scroll lands: its scroll there ends it.
	const glideTargetRef = useRef<number | null>(null);
	// A glide the reader cut short: until it would have landed, reaching the
	// bottom is the glide's leftover, not the reader coming back.
	const glideInterruptedUntilRef = useRef(0);
	// Gesture bookkeeping for the follow decision (see FOLLOW_RESUME_BOTTOM_PX).
	const lastGestureAtRef = useRef(0);
	const lastDownGestureAtRef = useRef(0);
	const lastUpGestureAtRef = useRef(0);
	const lastProgrammaticScrollAtRef = useRef(0);
	const lastScrollHeightRef = useRef(0);
	const [showJumpToLatest, setShowJumpToLatest] = useState(false);
	const lastItem = items[items.length - 1];

	const ref = useCallback((node: HTMLDivElement | null) => {
		messagesElRef.current = node;
		assignRef(listRef, node);
	}, [listRef]);

	// The app's own bottom pin: remembered, so the scroll event it causes is
	// never mistaken for the reader.
	const pinToBottom = useCallback((el: HTMLElement) => {
		lastProgrammaticScrollAtRef.current = performance.now();
		el.scrollTop = el.scrollHeight;
		lastScrollTopRef.current = el.scrollTop;
		lastScrollHeightRef.current = el.scrollHeight;
	}, []);

	// Gestures up stop following at once. Passive listeners, a boolean and a
	// timestamp each; a gesture up also stops a send or pill glide in progress
	// where the reader is, so it holds from the first moment after Send.
	useEffect(() => {
		const el = messagesElRef.current;
		if (!el) return;
		const stopFollowing = () => {
			autoFollowRef.current = false;
			const now = performance.now();
			if (now < smoothScrollUntilRef.current) {
				glideInterruptedUntilRef.current = smoothScrollUntilRef.current;
				lastProgrammaticScrollAtRef.current = now;
				// An instant write to the current position cancels the smooth one.
				if (typeof el.scrollTo === "function") el.scrollTo({ top: el.scrollTop, behavior: "auto" });
				else el.scrollTop = el.scrollTop;
			}
			smoothScrollUntilRef.current = 0;
			glideTargetRef.current = null;
		};
		const onWheel = (event: WheelEvent) => {
			const now = performance.now();
			lastGestureAtRef.current = now;
			if (event.deltaY > 0) lastDownGestureAtRef.current = now;
			if (event.deltaY < 0) {
				lastUpGestureAtRef.current = now;
				// Whether the chat overflows, not scrollTop: the browser may have applied
				// this wheel's scroll already, so a wheel that reached the top reads 0.
				if (el.scrollHeight - el.clientHeight > FOLLOW_RESUME_BOTTOM_PX) stopFollowing();
			}
		};
		let touchY: number | null = null;
		const onTouchStart = (event: TouchEvent) => {
			lastGestureAtRef.current = performance.now();
			touchY = event.touches[0]?.clientY ?? null;
		};
		const onTouchMove = (event: TouchEvent) => {
			lastGestureAtRef.current = performance.now();
			const y = event.touches[0]?.clientY;
			// A finger moving down drags the content down: reading back up.
			if (y !== undefined && touchY !== null && y > touchY) {
				lastUpGestureAtRef.current = lastGestureAtRef.current;
				stopFollowing();
			} else if (y !== undefined && touchY !== null && y < touchY) lastDownGestureAtRef.current = lastGestureAtRef.current;
			if (y !== undefined) touchY = y;
		};
		const onKeyDown = (event: globalThis.KeyboardEvent) => {
			const up = event.key === "PageUp" || event.key === "ArrowUp" || event.key === "Home";
			const down = event.key === "PageDown" || event.key === "ArrowDown" || event.key === "End";
			if (!up && !down) return;
			const target = event.target as HTMLElement | null;
			if (target && (target.tagName === "TEXTAREA" || target.tagName === "INPUT" || target.tagName === "SELECT" || target.isContentEditable)) return;
			if (down) {
				lastDownGestureAtRef.current = performance.now();
				return;
			}
			lastUpGestureAtRef.current = performance.now();
			stopFollowing();
		};
		el.addEventListener("wheel", onWheel, { passive: true });
		el.addEventListener("touchstart", onTouchStart, { passive: true });
		el.addEventListener("touchmove", onTouchMove, { passive: true });
		document.addEventListener("keydown", onKeyDown);
		return () => {
			el.removeEventListener("wheel", onWheel);
			el.removeEventListener("touchstart", onTouchStart);
			el.removeEventListener("touchmove", onTouchMove);
			document.removeEventListener("keydown", onKeyDown);
		};
	}, [empty]);

	// The chat's earlier messages: the next part is asked for while the reader is within a screen of the top, which
	// is also where a chat that does not fill the view sits. The asker drops a repeat while one is on its way.
	const earlierRef = useRef(earlier);
	earlierRef.current = earlier;
	const askEarlierNearTop = useCallback((el: HTMLElement) => {
		if (earlierRef.current?.more && el.scrollTop <= el.clientHeight) earlierRef.current.onLoad();
	}, []);
	useEffect(() => {
		const el = messagesElRef.current;
		if (el) askEarlierNearTop(el);
	}, [earlier, askEarlierNearTop]);

	const onScroll = useCallback(() => {
		const el = messagesElRef.current;
		if (!el) return;
		askEarlierNearTop(el);
		const now = performance.now();
		const previousScrollTop = lastScrollTopRef.current;
		const previousScrollHeight = lastScrollHeightRef.current;
		lastScrollTopRef.current = el.scrollTop;
		lastScrollHeightRef.current = el.scrollHeight;
		// A glide that has landed: its own last step, and from here a scroll is the reader's again.
		if (now < smoothScrollUntilRef.current && glideTargetRef.current !== null && Math.abs(el.scrollTop - glideTargetRef.current) <= 1) {
			smoothScrollUntilRef.current = 0;
			glideTargetRef.current = null;
			lastProgrammaticScrollAtRef.current = now;
			return;
		}
		// The app's own writes and glides decide nothing.
		if (now < smoothScrollUntilRef.current || now - lastProgrammaticScrollAtRef.current < PROGRAMMATIC_SCROLL_WINDOW_MS) return;
		// Content that shrank clamps scrollTop; that is not the reader either.
		const shrank = el.scrollHeight < previousScrollHeight;
		if (!shrank) {
			// Moving with no wheel or touch behind it: the scrollbar, or keys.
			const noGesture = now - lastGestureAtRef.current > GESTURE_SCROLL_WINDOW_MS;
			if (el.scrollTop < previousScrollTop - 1 && noGesture) {
				autoFollowRef.current = false;
			}
			// The reader reached the true bottom themselves: follow again.
			if (!autoFollowRef.current && bottomDistance(el) <= FOLLOW_RESUME_BOTTOM_PX && now >= glideInterruptedUntilRef.current) {
				autoFollowRef.current = true;
			}
			// Or scrolled down to just short of a bottom that keeps moving away.
			const downOnPurpose = noGesture || now - lastDownGestureAtRef.current <= GESTURE_SCROLL_WINDOW_MS;
			const caughtUp = el.scrollTop > previousScrollTop && bottomDistance(el) <= FOLLOW_CATCH_BOTTOM_PX && downOnPurpose && now - lastUpGestureAtRef.current > UP_GESTURE_QUIET_MS;
			if (!autoFollowRef.current && caughtUp && now >= glideInterruptedUntilRef.current) {
				autoFollowRef.current = true;
			}
		}
		setShowJumpToLatest(!autoFollowRef.current && shouldShowJumpToLatest(el, empty));
	}, [empty]);

	/** Glides to the bottom; false when there is no glide to run (reduced motion, no smooth scroll, already there). */
	const glideToBottom = useCallback((el: HTMLElement): boolean => {
		const target = Math.max(0, el.scrollHeight - el.clientHeight);
		if (prefersReducedMotion() || typeof el.scrollTo !== "function" || Math.abs(el.scrollTop - target) <= 1) return false;
		smoothScrollUntilRef.current = performance.now() + SMOOTH_SCROLL_MAX_MS;
		glideTargetRef.current = target;
		el.scrollTo({ top: target, behavior: "smooth" });
		return true;
	}, []);

	// The one animated scroll besides the send: the stream's own ticks never
	// animate, and they hold off until this glide has landed.
	const jumpToLatest = useCallback(() => {
		const el = messagesElRef.current;
		if (!el) return;
		autoFollowRef.current = true;
		setShowJumpToLatest(false);
		if (!glideToBottom(el)) pinToBottom(el);
	}, [pinToBottom, glideToBottom]);

	// The above-composer dock (consult / task card) shares the column with the
	// messages: when it mounts or grows it shrinks the scroll area from below,
	// which used to cut the latest message mid-line. Observe the messages box
	// and the dock slot, and re-pin to the bottom while auto-following (or
	// refresh the jump-to-latest affordance otherwise). The re-pin runs now AND
	// on the next frame: WebKit can deliver the observation while the scroll
	// geometry still reflects the previous layout, which would clamp the write.
	const dockShown = dock?.shown ?? false;
	useEffect(() => {
		const el = messagesElRef.current;
		if (!el || typeof ResizeObserver === "undefined") return;
		const dockEl = dock?.el.current ?? null;
		// With no dock nothing is measured, so what the last dock left behind
		// is cleared here.
		const column = dock?.column.current ?? null;
		if (!dockEl) column?.style.removeProperty("--above-composer-dock-height");
		// Re-pins only while following; a resize never moves a reader who
		// stopped following, it only refreshes the pill.
		const pinOrRefresh = () => {
			if (performance.now() < smoothScrollUntilRef.current) return;
			if (autoFollowRef.current) pinToBottom(el);
			else setShowJumpToLatest(shouldShowJumpToLatest(el, empty));
		};
		const observer = new ResizeObserver(() => {
			if (dockEl) {
				// The room's notices float above the composer; this keeps them
				// above the dock too (the workspace hint, a consult card).
				column?.style.setProperty("--above-composer-dock-height", `${dockEl.offsetHeight}px`);
			}
			pinOrRefresh();
			requestAnimationFrame(pinOrRefresh);
		});
		observer.observe(el);
		if (dockEl) observer.observe(dockEl);
		return () => observer.disconnect();
	}, [empty, dockShown, pinToBottom]);

	// Earlier messages drawn above keep what the reader sees where it was, the newest message included while following:
	// the view moves down by what was added. The height is the one the last commit left (measured below, after the pin).
	const earlierCountRef = useRef(0);
	const heightAfterCommitRef = useRef(0);
	useLayoutEffect(() => {
		const el = messagesElRef.current;
		const count = earlier?.parts.reduce((sum, part) => sum + part.items.length, 0) ?? 0;
		if (el && count > earlierCountRef.current && heightAfterCommitRef.current > 0) {
			lastProgrammaticScrollAtRef.current = performance.now();
			// From where the reader was, not where the browser left it: a browser that keeps its own anchor has moved it already.
			el.scrollTop = lastScrollTopRef.current + el.scrollHeight - heightAfterCommitRef.current;
			lastScrollTopRef.current = el.scrollTop;
			lastScrollHeightRef.current = el.scrollHeight;
		}
		earlierCountRef.current = count;
	}, [earlier?.parts]);

	useLayoutEffect(() => {
		const el = messagesElRef.current;
		if (!el) return;

		// A live send appends exactly one user message to the list as it was
		// (its last answer may get its unshown rest in the same render, so it
		// is compared by id); anything else that changes the first item (a
		// room switch, a fresh thread, a refetch after reattach) is a new list
		// and drops the reservation, so those still open at the bottom as before.
		const prevItems = prevItemsRef.current;
		prevItemsRef.current = items;
		const appendedSend = items.length === prevItems.length + 1
			&& lastItem?.kind === "user"
			&& !othersNewest
			&& (prevItems.length === 0 || items[items.length - 2]?.id === prevItems[prevItems.length - 1]?.id);
		if (appendedSend) {
			if (lastItem.id !== reservedTurnId) {
				// Render the reserved space first; this effect runs again for it.
				autoFollowRef.current = true;
				setReservedTurnId(lastItem.id);
				return;
			}
		} else if (reservedTurnId && items !== prevItems && items[0] !== prevItems[0]) {
			setReservedTurnId(null);
		}

		// Back in a room that is still answering: its question stands at the top and the view stays there, as if the
		// person had never left. Never once the reader has moved.
		const question = [...items].reverse().find((item) => item.kind === "user" && !item.steered)?.id;
		if (items[0]?.id !== openedRef.current.list) openedRef.current = { list: items[0]?.id, asked: question };
		if (busy && question && question === openedRef.current.asked && autoFollowRef.current) {
			if (reservedTurnId !== question) {
				setReservedTurnId(question);
				return;
			}
			openedRef.current.asked = undefined;
			fitReservedTurn(el);
			const above = el.querySelector(":scope > .transcript-turn.reserved")?.previousElementSibling;
			lastProgrammaticScrollAtRef.current = performance.now();
			el.scrollTop = above ? Math.ceil(el.scrollTop + above.getBoundingClientRect().bottom - el.getBoundingClientRect().top) : 0;
			lastScrollTopRef.current = el.scrollTop;
			lastScrollHeightRef.current = el.scrollHeight;
			lastItemIdRef.current = lastItem?.id ?? null;
			autoFollowRef.current = false;
			setShowJumpToLatest(shouldShowJumpToLatest(el, empty));
			return;
		}

		const lastItemId = lastItem?.id ?? null;
		const lastItemChanged = lastItemIdRef.current !== lastItemId;
		lastItemIdRef.current = lastItemId;
		if (lastItemChanged && lastItem?.kind === "user" && !othersNewest) {
			autoFollowRef.current = true;
			if (lastItem.id === reservedTurnId) {
				// The reserved turn is at least the box's height, so the bottom
				// of the list is the sent message at the top of the box, with
				// what sits above it just out of view (fitReservedTurn). The
				// view stays where it lands: the answer grows below until the
				// reader scrolls down to it.
				fitReservedTurn(el);
				if (!glideToBottom(el)) pinToBottom(el);
				autoFollowRef.current = false;
				setShowJumpToLatest(false);
				return;
			}
		}

		if (performance.now() < smoothScrollUntilRef.current) return;

		if (autoFollowRef.current) {
			pinToBottom(el);
			setShowJumpToLatest(false);
			return;
		}

		// Each reveal tick commits one items change, so while not following
		// this measures the growing reply once per tick and never per token.
		setShowJumpToLatest(shouldShowJumpToLatest(el, empty));
	}, [busy, empty, items, lastItem, reservedTurnId, pinToBottom, glideToBottom, othersNewest, ...watch]);

	useLayoutEffect(() => {
		heightAfterCommitRef.current = messagesElRef.current?.scrollHeight ?? 0;
	});

	return { ref, onScroll, showJumpToLatest, jumpToLatest, reservedTurnId };
}

/** The chat's list of messages, scrolled by `scroll`, with the way back to the newest over its foot while the reader is further up. */
export function ChatMessages({ scroll, jumpWords, className, children }: { scroll: ChatScroll; jumpWords: string; className?: string; children: ReactNode }) {
	return (
		<div className="messages-frame">
			<div className={className ? `messages ${className}` : "messages"} ref={scroll.ref} onScroll={scroll.onScroll} data-has-unseen-latest={scroll.showJumpToLatest ? "true" : undefined}>
				{children}
			</div>
			{scroll.showJumpToLatest && (
				<button type="button" className="jump-to-latest" onClick={scroll.jumpToLatest} aria-label="Jump to latest message" title="Jump to the newest message">
					{jumpWords}
				</button>
			)}
		</div>
	);
}
