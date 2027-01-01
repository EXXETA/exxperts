import { useLayoutEffect, useSyncExternalStore } from "react";
import { PHONE_MEDIA } from "../phone-viewport";
import { isTouchScreen } from "../platform";
import { useRemoteClientContext } from "../remote-client-context";

// Turned sideways, a phone is wider than that but no higher than a hand.
const phoneWidth = window.matchMedia(`${PHONE_MEDIA}, (max-height: 500px) and (pointer: coarse)`);
const watchWidth = (listener: () => void) => { phoneWidth.addEventListener("change", listener); return () => phoneWidth.removeEventListener("change", listener); };

/** Whether this is the screen of a phone, paired or not. */
export const isPhoneScreen = (): boolean => phoneWidth.matches && isTouchScreen();

/** Whether this page is the app on a paired phone: a remote device at phone width. A narrow window at the computer is not. */
export function usePhoneApp(): boolean {
	const { remote } = useRemoteClientContext();
	const phoneApp = useSyncExternalStore(watchWidth, () => phoneWidth.matches) && remote;
	// What 43-phone-app.css keys on, set before the first paint that knows it.
	useLayoutEffect(() => { document.documentElement.classList.toggle("phone-app", phoneApp); }, [phoneApp]);
	return phoneApp;
}

/** Whether the page runs as an app from the home screen, with no browser around it. */
export function onHomeScreen(): boolean {
	return window.matchMedia("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true;
}
