export const MAX_GUESSES = 5;

/**
 * Merge the guess sources, most trusted first: this payee's own history, then
 * the AI's ranking, then the user's most-used categories. Drops anything not
 * in `valid` (an archived or someone else's category) and duplicates.
 */
export function rankGuesses(args: {
  history: string[];
  ai: string[];
  popular: string[];
  valid: ReadonlySet<string>;
  limit?: number;
}): string[] {
  const out: string[] = [];
  const limit = args.limit ?? MAX_GUESSES;
  for (const id of [...args.history, ...args.ai, ...args.popular]) {
    if (out.length >= limit) break;
    if (!args.valid.has(id) || out.includes(id)) continue;
    out.push(id);
  }
  return out;
}
