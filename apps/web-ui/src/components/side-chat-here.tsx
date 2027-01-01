// What opens the side chat (side-chat.tsx), for the places in a chat that offer it.

import { createContext, type ReactNode, useMemo, useRef } from "react";

export const ON_THE_SIDE = "On the side", ASK_ON_THE_SIDE = "Ask on the side";

export const AskOnSide = createContext<((marked: string) => void) | null>(null);
/** Around the room's chat. `onAsk`: null where there is no side chat, as on a shared server. */
export function SideChatHere({ onAsk, children }: { onAsk: ((marked: string) => void) | null; children: ReactNode }) {
	// The page draws itself again with every word of an answer: the answers above need not.
	const latest = useRef(onAsk), may = onAsk !== null;
	latest.current = onAsk;
	const value = useMemo(() => (may ? (marked: string) => latest.current?.(marked) : null), [may]);
	return <AskOnSide.Provider value={value}>{children}</AskOnSide.Provider>;
}
