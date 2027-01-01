import type { ReactNode } from "react";

/** What a place holds while it holds nothing: the same in all three. */
export const EmptyPlace = ({ icon, title, line }: { icon: ReactNode; title: string; line: string }) => <div className="place-empty"><span className="place-sign" aria-hidden="true">{icon}</span><h3>{title}</h3><p>{line}</p></div>;
