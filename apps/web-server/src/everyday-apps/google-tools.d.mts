// The types of google-tools.mjs beside it; the two change together.
export type GooglePart = "gmail" | "calendar" | "files";
export type GoogleService = "gmail" | "calendar" | "drive" | "docs" | "sheets";
export interface GoogleTool { name: string; part: GooglePart; service: GoogleService; tool: string; args: string[]; changes?: true; needs?: string[]; repeats?: true }
export declare const GOOGLE_PARTS: Readonly<Record<GooglePart, { name: string; read: string[]; write: string[] }>>;
export declare const GOOGLE_PART_NAMES: readonly GooglePart[];
export declare const GOOGLE_TOOLS: readonly GoogleTool[];
export declare const googleRights: (part: GooglePart, may: "read" | "write") => string[];
export declare const googleOwnName: (name: string) => string;
export declare function googlePlaces(standIn?: unknown): { authorize: string; token: string; server: (service: GoogleService) => string };
