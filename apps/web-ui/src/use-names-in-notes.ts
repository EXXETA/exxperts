import { useSyncExternalStore } from "react";
import { namesInNotes, whenNamesCome } from "./notes-to-you-here";

/** Draws a note again once the person's name is known. */
export const useNamesInNotes = (): readonly string[] => useSyncExternalStore(whenNamesCome, namesInNotes);
