import { shell } from "./shell";

/**
 * On Windows the window's three buttons stand in the page's top row (styles/57-desktop-windows.css). They are the
 * system's, which doesn't zoom them with the page, so the page says when it was zoomed, and the shell makes them as
 * tall as the row again. In full screen the system takes them away, and only the shell says so. A zoom is a resize with
 * another number of the screen's points in each of the page's.
 */
export function keepWindowButtonsOnTheRow(): void {
	const tell = shell()?.zoomed;
	if (!tell) return;
	shell()?.onFull?.((full) => { document.documentElement.classList.toggle("window-full", full); });
	let zoom = window.devicePixelRatio;
	window.addEventListener("resize", () => {
		if (window.devicePixelRatio === zoom) return;
		zoom = window.devicePixelRatio;
		tell();
	});
	// It may open zoomed, as it was left.
	tell();
}
