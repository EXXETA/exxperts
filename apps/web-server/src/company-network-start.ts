/** Loaded before every other part, so that none of them calls out on its own first. */
import { joinCompanyNetwork } from "./company-network.js";

// The system's own settings take a moment to read, and nothing of the start waits for them.
void joinCompanyNetwork();
