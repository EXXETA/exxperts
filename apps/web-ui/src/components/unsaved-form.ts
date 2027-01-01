import { useEffect } from "react";
import { confirmDialog } from "./confirm-dialog";
import { t } from "../words";

/**
 * Asks before a settings form that holds words is dropped, as the Instructions
 * pages do, without their Save: a half-filled form can't be saved, and saving
 * a connector would start its program.
 */
export function confirmDroppingForm(form: string, verb: "Close" | "Leave" = "Close"): Promise<boolean> { // not shown
	return confirmDialog({ title: "Unsaved changes", body: `The ${form} has unsaved changes.`, confirmLabel: verb === "Leave" ? t("Leave without saving") : t("Close without saving"), cancelLabel: "Keep editing", danger: true });
}

/** The form with words in it that the Settings window shows now. */
let shown: string | null = null;

/** A form on a page of the Settings window: while it holds words, the window asks before it goes. */
export function useUnsavedForm(form: string, holdsWords: boolean): void {
	useEffect(() => {
		if (!holdsWords) return;
		shown = form;
		return () => { shown = null; };
	}, [form, holdsWords]);
}

/** Whether the Settings window may close or show another page: asked only while a form there holds words. */
export async function mayLeaveForm(verb: "Close" | "Leave"): Promise<boolean> {
	return shown === null || confirmDroppingForm(shown, verb);
}
