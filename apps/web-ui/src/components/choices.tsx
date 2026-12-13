import { useLayoutEffect, useRef, type ComponentProps } from "react";
import { glideMark } from "../open-close";

/** A few choices beside each other, one of them picked: its mark glides from the last one picked to the new one. */
export function Choices({ className = "", ...props }: ComponentProps<"div">) {
	const box = useRef<HTMLDivElement>(null), last = useRef<HTMLElement | null>(null);
	useLayoutEffect(() => {
		const picked = box.current?.querySelector<HTMLElement>(':scope > :is([aria-pressed="true"], .active)') ?? null, from = last.current;
		last.current = picked;
		if (picked && from?.isConnected && from !== picked) glideMark(from, picked);
	});
	return <div ref={box} className={`choices ${className}`} {...props} />;
}
