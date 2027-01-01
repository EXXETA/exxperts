import { type ReactNode, useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { containTab } from "./contain-tab";
import { useEscapeKey } from "./use-escape-key";

/** A window over the page for one thing to choose or set, drawn as the app's questions are (confirm-dialog.tsx), which come over it. `busy`: it can't be left while that goes on. */
export function SmallWindow({ title, className, busy = false, onClose, children }: { title: string; className: string; busy?: boolean; onClose: () => void; children: ReactNode }) {
	const card = useRef<HTMLElement>(null);
	const leave = () => { if (!busy) onClose(); };
	useEscapeKey(leave);
	useEffect(() => {
		const returnTo = document.activeElement instanceof HTMLElement ? document.activeElement : null;
		card.current?.focus();
		return () => { if (returnTo?.isConnected) returnTo.focus(); };
	}, []);
	// On the page itself: inside the panel, which keeps its own size, it would cover the panel alone.
	return createPortal(
		<div className="checkpoint-preview-backdrop maintain-confirm-backdrop" role="dialog" aria-modal="true" aria-label={title} onKeyDown={(event) => containTab(event, card.current)} onClick={(event) => { if (event.target === event.currentTarget) leave(); }}>
			<section className={`checkpoint-input-card maintain-confirm-card ${className}`} ref={card} tabIndex={-1}>
				<h2>{title}</h2>
				{children}
			</section>
		</div>,
		document.body,
	);
}
