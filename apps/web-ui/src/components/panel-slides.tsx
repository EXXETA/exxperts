import { Component, type RefObject } from "react";
import { holdForPanel } from "../open-close";

interface Props {
	workbench: RefObject<HTMLDivElement | null>;
	/** What stands beside the chat, "" for nothing; null where it takes the chat's place, as on a phone. */
	holds: string | null;
	/** Counts the times the page itself put the panel there, as a room opens: that is no movement. */
	placed: number;
}

/** Lets the panel beside the chat open and close as the sidebar does, whatever opened or closed it. A class: only one is told before the page changes. */
export class PanelSlides extends Component<Props> {
	getSnapshotBeforeUpdate(before: Props): (() => void) | null {
		const { workbench, holds, placed } = this.props;
		if (holds === null || before.holds === null || holds === before.holds || placed !== before.placed) return null;
		return workbench.current && holdForPanel(workbench.current);
	}
	// After what the app itself changes as a panel opens, its width and the sidebar that gives way, and still before the page is drawn.
	componentDidUpdate(_props: Props, _state: unknown, slide: (() => void) | null): void { if (slide) queueMicrotask(slide); }
	render() { return null; }
}
