/** The words of a job's question about all its pages (job-pages.ts). No imports: the page reads this file too. */
export const OPEN_PAGES_QUESTION = "Open the public pages it finds, for this job?";
export const OPEN_PAGES_YES = "Open them";
export const OPEN_PAGES_NO = "Ask me first";
const STILL_ASKS = "It still asks before words from your files, mail or notes go to a new site";
const REACH = `${OPEN_PAGES_YES}: any public page, until this job is done. ${STILL_ASKS}`;
const AI_SEARCHES = ". Once it has read a file or a mail, it asks before a web search takes such words along too.", WE_SEARCH = " or into a web search.";
/** What the yes reaches. `aiSearches`: the AI's company searches for the job, where no question of ours comes first, until the job reads something private (native-provider-search.ts). */
export const openPagesReach = (aiSearches: boolean): string => `${REACH}${aiSearches ? AI_SEARCHES : WE_SEARCH}`;
/** The same where it comes with the yes to a job's plan (job-plan.ts). */
export const planPagesReach = (aiSearches: boolean): string => `Start also lets it open public pages until it is done. ${STILL_ASKS}${aiSearches ? AI_SEARCHES : WE_SEARCH}`;
export const OPEN_PAGES_NO_LINE = `With “${OPEN_PAGES_NO}” it shows you the addresses and waits for your yes.`;
/** While the yes holds. */
export const OPENS_PAGES_LINE = "Opens public pages without asking until it is done.";
