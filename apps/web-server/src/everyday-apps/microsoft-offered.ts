import { EXXPERTS_AT_MICROSOFT, isMicrosoftId } from "./microsoft-tools.mjs";

/** The app exxperts is at Microsoft, or none as long as it isn't registered. */
export const ownMicrosoftApp = (): string | null => [process.env.EXXPERTS_MICROSOFT_APP?.trim(), EXXPERTS_AT_MICROSOFT].find((id) => id !== undefined && isMicrosoftId(id)) ?? null;

/**
 * Whether a Microsoft account can be connected. Not before exxperts is registered at Microsoft and was tried with a real
 * account: until then no screen, no answer of a room and no page of the guide speaks of it. The page has its own
 * (apps/web-ui/src/everyday-apps/microsoft-offered.ts). The checks bring a stand-in.
 */
export const microsoftOffered = (): boolean => ownMicrosoftApp() !== null || Boolean(process.env.EXXPERTS_MICROSOFT_STAND_IN);
