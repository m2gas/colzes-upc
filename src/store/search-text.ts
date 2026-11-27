/**
 * Folds text for matching user queries against Subject names (and later Exam
 * titles). Currently Unicode-aware case folding only; accent folding belongs to
 * ticket 02 and goes here, so every query path picks it up.
 */
export function foldForSearch(text: string): string {
  return text.toLocaleLowerCase("ca").replace(/\s+/g, " ").trim();
}
