// The close code with which a shared server asks a page to open its live
// connection again at once, saying nothing to its person (App.tsx). Its own
// browser-safe module, so the page reads it without importing the server's
// edition registry.
export const RECONNECT_QUIETLY_CLOSE_CODE = 4307;
