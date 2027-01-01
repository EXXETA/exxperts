// First: what the others ask for as they load waits for the key, and how wide they take the page to be is settled.
import { withPageKey } from "./page-key";
import React from "react";
import { createRoot } from "react-dom/client";
import { installAnswerCopy } from "./answer-copy";
import { App } from "./App";
import { AppErrorBoundary } from "./components/app-error-boundary";
import { ConfirmDialogHost } from "./components/confirm-dialog";
import { KeysList } from "./components/keys-list";
import { VoiceInFields } from "./components/voice-field";
import { AppMenuHost } from "./desktop/app-menu-button";
import { narrowsLater } from "./desktop/narrow-window";
import { keepWindowButtonsOnTheRow } from "./desktop/window-buttons";
import { installHistoryKeys } from "./history-arrows";
import { installMessagesGutter } from "./messages-gutter";
import { dropOldDrafts, markFileDrafts } from "./components/file-edit/file-draft";
import { SidebarCollapsedAffordance } from "./sidebar-collapse";
import { installOpenClose } from "./open-close";
import { installPhoneViewportTracking } from "./phone-viewport";
import { installPressedHasFocus } from "./pressed-has-focus";
import { fetchRemoteClientContext } from "./remote-client-context";
import { installSweepSteps } from "./sweep-steps";
import { installWindowFocus } from "./window-focus";


// Desktop-app gating: the Electron shell appends this UA token, and the
// desktop-only CSS (drag region, clearance of the window's buttons) keys off these
// classes. Lives in the bundle because the app origin's CSP deliberately
// blocks inline scripts; runs before the first render.
if (navigator.userAgent.includes("ExxpertsDesktop")) {
	document.documentElement.classList.add("desktop-app");
	narrowsLater();
	if (navigator.userAgent.includes("Macintosh")) document.documentElement.classList.add("desktop-app-mac");
	if (navigator.userAgent.includes("Windows")) {
		document.documentElement.classList.add("desktop-app-win");
		keepWindowButtonsOnTheRow();
	}
}

// Every window on Windows, a browser's too (01-base.css).
if (navigator.userAgent.includes("Windows")) document.documentElement.classList.add("draws-bars");

// Phone keyboard/viewport tracking (no-op above the phone breakpoint).
installPhoneViewportTracking();

// A copy inside an answer leaves the page's look behind.
installAnswerCopy();

installHistoryKeys();

// In Safari too, a pressed button has the focus.
installPressedHasFocus();

// The answers are as wide as the message box, beside any scrollbar.
installMessagesGutter();

// Menus and windows open and close alike.
installOpenClose();

// The keys go into a window as it opens, and back as it closes.
installWindowFocus();

// What a room does now shines without keeping the whole page awake.
installSweepSteps();

// Words of files kept by an earlier version are this data's, where there is no other.
void fetchRemoteClientContext().then(markFileDrafts);

// Once the page has settled: words of files nobody came back to.
window.setTimeout(() => dropOldDrafts(), 30_000);

withPageKey(() => createRoot(document.getElementById("root")!).render(
	<React.StrictMode>
		{/* Desktop-only window drag strip (display:none in browsers); a real
		    element because -webkit-app-region does not apply to pseudo-elements. */}
		<div className="desktop-drag-strip" aria-hidden="true" />
		{/* A render error shows one sentence and Reload, not a blank page. */}
		<AppErrorBoundary>
			<App />
			{/* After the app: the mac app takes a no-drag box out of the drag area in the
			    page's order, so a bar that drags and comes later would cover this button. */}
			<SidebarCollapsedAffordance />
			<AppMenuHost />
			<ConfirmDialogHost />
			<KeysList />
			<VoiceInFields />
		</AppErrorBoundary>
	</React.StrictMode>,
));
