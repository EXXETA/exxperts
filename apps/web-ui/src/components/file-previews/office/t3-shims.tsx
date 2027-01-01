// Stand-ins for the T3 Code app pieces its Office viewer used: its translation
// layer, its tooltip, icons, resize observer and panel chrome. The viewer's own
// files stay close to T3 Code's, so these take their names.
import { type KeyboardEvent as ReactKeyboardEvent, type ReactElement, type ReactNode } from "react";
import { said } from "../../../words";

type Value = string | number | Record<string, unknown>;

function text(parts: TemplateStringsArray | string, values: Value[]): string {
	if (typeof parts === "string") return parts;
	let out = parts[0] ?? "";
	values.forEach((value, index) => {
		out += typeof value === "object" && value !== null ? String(Object.values(value)[0] ?? "") : String(value);
		out += parts[index + 1] ?? "";
	});
	return out;
}

/** The sentence in the person's language. */
export function msg(parts: TemplateStringsArray | string, ...values: Value[]): string {
	return said(text(parts, values));
}
export const part = msg;
export const m = (message: string) => message;
export const useGT = () => msg;
export function plural(input: { count: number }, forms: { one: string; other: string }): string {
	return said(input.count === 1 ? forms.one : forms.other);
}
export function T({ children }: { children: ReactNode }) {
	return <>{typeof children === "string" ? said(children) : children}</>;
}

export function observeResize(element: Element, callback: (entries: ResizeObserverEntry[]) => void): () => void {
	const observer = new ResizeObserver((entries) => callback(entries));
	observer.observe(element);
	return () => observer.disconnect();
}

/** The panel's tooltips are the browser's own title. */
export function SharedTooltipTrigger({ render, label }: { render: ReactElement; label: string }) {
	return <span title={label}>{render}</span>;
}

export function ChevronLeftIcon(_props: { className?: string }) {
	return <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2"><path d="m15 18-6-6 6-6" /></svg>;
}
export function ChevronRightIcon(_props: { className?: string }) {
	return <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2"><path d="m9 18 6-6-6-6" /></svg>;
}

export const FILE_SURFACE_SUBHEADER_CLASS = "office-subheader";

export function FileSurfaceAction(props: { readonly label: string; readonly disabled?: boolean; readonly onPress: () => void; readonly children: ReactNode }) {
	return (
		<button type="button" className="office-action" disabled={props.disabled ?? false} onClick={props.onPress} aria-label={props.label} title={props.label}>
			{props.children}
		</button>
	);
}

export function FileSurfaceNotice(props: { readonly children: ReactNode }) {
	return <div role="status" className="office-notice">{props.children}</div>;
}

export function FileSurfaceLoading(_props: { readonly className?: string }) {
	return <div className="file-view-loading" aria-busy="true" />;
}

/** Cmd/Ctrl+A inside a preview selects only that preview, not the whole app. */
export function selectRenderedContentOnSelectAll(event: ReactKeyboardEvent<HTMLElement>) {
	if (event.defaultPrevented || event.nativeEvent.isComposing) return;
	const mac = /mac/i.test(navigator.platform);
	const selectAll = event.key.toLowerCase() === "a" && (mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey) && !event.shiftKey && !event.altKey;
	const origin = event.nativeEvent.composedPath()[0];
	if (!selectAll || origin instanceof HTMLInputElement || origin instanceof HTMLTextAreaElement) return;
	event.preventDefault();
	window.getSelection()?.selectAllChildren(event.currentTarget);
}

/** Marks the moment the first page, slide or sheet of a file reaches the screen, once per page load, for the smokes to time. */
export function markPainted() {
	const root = document.documentElement;
	if (!root.dataset.officePainted) root.dataset.officePainted = String(performance.now());
}
