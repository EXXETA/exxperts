/**
 * What every Create of one filled-in card carries, made from the call that filled it in. A task's id has 64 characters at
 * most, and some AIs number their calls with more than fit beside "offer-": such a card could never be created. Free of the
 * server's own modules: the page makes it too.
 */
export const offerCardId = (callId: string): string => `offer-${callId.replace(/[^A-Za-z0-9_-]/g, "").slice(-58)}`;
/** Whether a Create came from a filled-in card. */
export const isOfferCardId = (id: string | undefined): boolean => id?.startsWith("offer-") === true;
