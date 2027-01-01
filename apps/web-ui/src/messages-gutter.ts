/**
 * The room a scrollbar takes beside the messages, as `--messages-gutter` on
 * the page. The messages keep it free on both sides (03-room-shell.css) and
 * the message box under them has none, so their side padding leaves it out
 * and the answers are exactly as wide as the box (43-room-frame.css). It is
 * 0 where the system lays its scrollbars over the page.
 */
export function installMessagesGutter(): void {
	const measure = () => {
		const probe = document.createElement("div");
		probe.style.cssText = "position: absolute; visibility: hidden; width: 100px; overflow-y: auto; scrollbar-gutter: stable;";
		document.body.append(probe);
		document.documentElement.style.setProperty("--messages-gutter", `${probe.offsetWidth - probe.clientWidth}px`);
		probe.remove();
	};
	measure();
	// Zooming the page changes how many of its pixels the bar takes.
	window.addEventListener("resize", measure);
}
