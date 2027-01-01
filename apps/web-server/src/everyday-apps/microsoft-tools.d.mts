// The types of microsoft-tools.mjs beside it; the two change together.
export type MicrosoftPart = "mail" | "calendar" | "files" | "sites" | "chats" | "channels";
export type MicrosoftKind = "private" | "work";
export declare const MICROSOFT_PARTS: Readonly<Record<MicrosoftPart, { name: string; work?: true; it: boolean; read: readonly string[]; write: readonly string[] }>>;
export declare const MICROSOFT_PART_NAMES: readonly MicrosoftPart[];
export declare const microsoftPartsOf: (kind: MicrosoftKind) => MicrosoftPart[];
export declare const microsoftRights: (part: MicrosoftPart, may: "read" | "write") => readonly string[];
export declare const plainRight: (right: unknown) => string;
export declare const MICROSOFT_RIGHT_WORDS: Readonly<Record<string, string>>;
export declare const MICROSOFT_CHANGES: readonly string[];
export declare const microsoftOnlyLooks: (tool: string) => boolean;
export declare const microsoftKind: (tool: string) => "mail" | "calendar" | "microsoft";
export declare const EXXPERTS_AT_MICROSOFT: string;
export declare const isMicrosoftId: (text: unknown) => text is string;
export declare function microsoftPlaces(directory: string | undefined, standIn?: unknown): { authorize: string; token: string; agree: string; graph: string; standIn: string | null };
