// Safari, on a Mac and an iPhone, gives a pressed button no focus: what had it loses it to nothing. So a panel, dialog or
// menu that hears its own keys stopped hearing them once a button in it was pressed, and Escape went to what lies below:
// it closed a whole file where it should have left cropping. A field that is done when the focus leaves it was also told
// that it went nowhere, not to the button beside it. Here a pressed button has the focus, as in every other browser.

const PRESSED = "button, summary, a[href], [role='button'], [role='tab'], [role='menuitem'], [role='option'], input[type='checkbox'], input[type='radio'], input[type='button'], input[type='submit']";
/** A press that starts a drag, which only the browser's own answer to it begins. */
const DRAGGED = "a[href], [draggable='true']";

/** Shows that it takes keys however it got the focus. */
export const WRITTEN_IN = "textarea, select, [contenteditable]:not([contenteditable='false']), input:not([type='checkbox'], [type='radio'], [type='button'], [type='submit'])";

/** No ring: it was pressed, not reached by a key. */
const give = (to: HTMLElement) => to.focus({ preventScroll: true, focusVisible: false } as FocusOptions);

function pressedIn(event: Event): HTMLElement | null {
	const pressed = event.target instanceof Element ? event.target.closest<HTMLElement>(PRESSED) : null;
	return pressed && !(pressed as HTMLButtonElement).disabled ? pressed : null;
}

export function installPressedHasFocus(): void {
	if (!navigator.vendor.startsWith("Apple")) return;
	let byFinger = false, byPress = false;
	window.addEventListener("pointerdown", (event) => { byFinger = event.pointerType === "touch"; byPress = true; }, true);
	window.addEventListener("keydown", () => { byPress = false; }, true);
	// What the app gives the focus to after a press, such as a button drawn anew or the one that opened a window, was no
	// more reached by a key than what was pressed. Other browsers know that by themselves, from the focus the press gave;
	// this one was given by us. All rooms would else take a pressed button for someone at the keyboard, and hold still for them.
	const focus = HTMLElement.prototype.focus;
	HTMLElement.prototype.focus = function (options?: FocusOptions & { focusVisible?: boolean }) {
		focus.call(this, byPress && options?.focusVisible === undefined && !this.matches(WRITTEN_IN) ? { ...options, focusVisible: false } as FocusOptions : options);
	};
	// After every other listener, so one that keeps the focus where it is has said so. A finger's press leaves the field
	// its keyboard until the click.
	window.addEventListener("mousedown", (event) => {
		const pressed = event.button === 0 && !event.defaultPrevented && !byFinger ? pressedIn(event) : null;
		if (!pressed || pressed.closest(DRAGGED)) return;
		give(pressed);
		// Safari would take it away again.
		if (document.activeElement === pressed) event.preventDefault();
	});
	// Before every other listener, so one that puts the focus elsewhere has the last word.
	window.addEventListener("click", (event) => {
		const pressed = event.detail > 0 ? pressedIn(event) : null, has = document.activeElement;
		if (pressed && has !== pressed && (!has || (has.contains(pressed) && !pressed.contains(has)))) give(pressed);
	}, true);
}
