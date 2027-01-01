import { Component, type ErrorInfo, type ReactNode } from "react";
import { t } from "../words";

/**
 * The app's one safety net: a render error anywhere below shows one plain
 * sentence and a way back, instead of a blank page. What went wrong goes to
 * the console, never onto the screen. With `leaveOut`, it guards one part of
 * the page that can go without it: a render error draws nothing there, and the
 * rest of the page goes on.
 */
export class AppErrorBoundary extends Component<{ children: ReactNode; leaveOut?: true }, { failed: boolean }> {
	state = { failed: false };

	static getDerivedStateFromError(): { failed: boolean } {
		return { failed: true };
	}

	componentDidCatch(error: Error, info: ErrorInfo): void {
		console.error("The page stopped drawing:", error, info.componentStack);
	}

	render(): ReactNode {
		if (!this.state.failed) return this.props.children;
		if (this.props.leaveOut) return null;
		return (
			<div className="app-error-boundary" role="alert">
				{/* A file, not a drawn door: what draws the doors may be what failed. */}
				<img src="/brand/icon-192.png" alt="" width={64} height={64} />
				<h1>This page stopped working</h1>
				<p>Your rooms and what they know are safe. Reloading usually fixes it.</p>
				<button type="button" className="rs-btn rs-btn-primary" onClick={() => location.reload()}>Reload</button>
			</div>
		);
	}
}

/**
 * The same for one part of the page: only that part says it can't be shown, and everything beside it stays and works.
 * It is drawn again on Try again, and by itself once `drawnFrom` changes, such as another room or a new message.
 * `instead` stands in its place where a plainer drawing of it exists.
 */
export class PartBoundary extends Component<{ children: ReactNode; /** What can't be shown, as its sentence begins. */ what: string; drawnFrom?: unknown; className?: string; instead?: ReactNode; onClose?: () => void }, { failed: boolean; from: unknown }> {
	state = { failed: false, from: this.props.drawnFrom };

	static getDerivedStateFromError(): { failed: boolean } {
		return { failed: true };
	}

	static getDerivedStateFromProps(props: { drawnFrom?: unknown }, state: { failed: boolean; from: unknown }): { failed: boolean; from: unknown } | null {
		return Object.is(props.drawnFrom, state.from) ? null : { failed: false, from: props.drawnFrom };
	}

	componentDidCatch(error: Error, info: ErrorInfo): void {
		console.error(`${this.props.what} can't be shown:`, error, info.componentStack);
	}

	render(): ReactNode {
		const { what, className, instead, onClose, children } = this.props;
		if (!this.state.failed) return children;
		return (
			<>
				<div className={`part-failed${className ? ` ${className}` : ""}`} role="alert">
					<p>{t("{what} can't be shown right now. Nothing is lost.", { what })}</p>
					<div className="part-failed-buttons">
						<button type="button" className="rs-btn rs-btn-sm" onClick={() => this.setState({ failed: false })}>{t("Try again")}</button>
						{onClose && <button type="button" className="rs-btn rs-btn-sm" onClick={onClose}>{t("Close")}</button>}
					</div>
				</div>
				{instead}
			</>
		);
	}
}
