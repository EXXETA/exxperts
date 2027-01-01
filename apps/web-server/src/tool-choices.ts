import { Type } from "typebox";

/** A tool parameter that takes one of these words. Said as an enum: a union of literals tells an AI the same in three times the text, with every message. */
export const oneOf = <Word extends string>(words: readonly Word[], options: { description?: string } = {}) => Type.Unsafe<Word>({ type: "string", enum: [...words], ...options });
