/**
 * Melody <-> name codec (version 3: morphology + syntax).
 *
 * encode() always gives the same name for the same melody (in any key, at any
 * tempo); decode() gives that melody back; no two melodies share a name.
 * Other valid spellings decode too, and report the canonical name ("aliases").
 *
 * See morphology.ts (how a word spells notes) and syntax.ts (how words combine).
 */
export * from './morphology';
export * from './syntax';
