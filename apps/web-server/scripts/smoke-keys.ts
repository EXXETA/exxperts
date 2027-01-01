// The keys that go to a line's end and its beginning: a Mac's End key only moves the page.
const mac = process.platform === "darwin";
export const LINE_END = mac ? "Meta+ArrowRight" : "End";
export const LINE_START = mac ? "Meta+ArrowLeft" : "Home";
