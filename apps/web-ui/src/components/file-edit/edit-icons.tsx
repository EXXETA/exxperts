import { Icon } from "../icons";

/** The marks of the tools for writing, of the same make as the app's own (icons.tsx). */

export const BoldIcon = () => <Icon><path d="M4.8 3h3.7a2.4 2.4 0 0 1 0 4.8H4.8z" /><path d="M4.8 7.8h4.4a2.6 2.6 0 0 1 0 5.2H4.8z" /></Icon>;
export const ItalicIcon = () => <Icon><path d="M7 3h4.5" /><path d="M4.5 13H9" /><path d="M9.4 3 6.6 13" /></Icon>;
export const BulletsIcon = () => <Icon><path d="M6.5 4h7" /><path d="M6.5 8h7" /><path d="M6.5 12h7" /><path d="M3 4h.01" strokeWidth={2.2} /><path d="M3 8h.01" strokeWidth={2.2} /><path d="M3 12h.01" strokeWidth={2.2} /></Icon>;
export const NumbersIcon = () => <Icon><path d="M7 4h6.5" /><path d="M7 8h6.5" /><path d="M7 12h6.5" /><path d="m2.4 3.2 1.1-.6v3.3" strokeWidth={1.3} /><path d="M2.3 10.6c.3-1 2-.9 2 .1 0 .8-1.3 1.3-2 2.3h2.1" strokeWidth={1.3} /></Icon>;
export const TicksIcon = () => <Icon><path d="m2.3 4 1 1 1.8-2" /><path d="m2.3 11 1 1 1.8-2" /><path d="M7.5 4.2h6" /><path d="M7.5 11.2h6" /></Icon>;
export const LinkIcon = () => <Icon><path d="M6.7 9.3a2.6 2.6 0 0 0 3.7 0l2.2-2.2a2.6 2.6 0 0 0-3.7-3.7l-.8.8" /><path d="M9.3 6.7a2.6 2.6 0 0 0-3.7 0L3.4 8.9a2.6 2.6 0 0 0 3.7 3.7l.8-.8" /></Icon>;
export const TableIcon = () => <Icon><rect x="2.5" y="3" width="11" height="10" rx="1.5" /><path d="M2.5 6.5h11" /><path d="M8 6.5V13" /></Icon>;
export const UndoIcon = () => <Icon><path d="M5.5 3.5 2.8 6.2l2.7 2.7" /><path d="M2.8 6.2h6.4a3.5 3.5 0 0 1 0 7H6.5" /></Icon>;
export const RedoIcon = () => <Icon><path d="m10.5 3.5 2.7 2.7-2.7 2.7" /><path d="M13.2 6.2H6.8a3.5 3.5 0 0 0 0 7h2.7" /></Icon>;
