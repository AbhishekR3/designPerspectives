/** An error as a page shows it. Pure. */

/** What a browser throws when no answer comes at all: each says it in words of its own ("Failed to fetch", "Load failed", "NetworkError when attempting to fetch resource."). */
const NO_ANSWER = /^(?:Failed to fetch|Load failed|NetworkError\b.*|fetch failed)$/;

export const NO_ANSWER_TEXT = "The server does not answer. Check that dp is still running, then try again.";

export const errorMessage = (e: unknown): string => {
  if (e instanceof TypeError && NO_ANSWER.test(e.message)) return NO_ANSWER_TEXT;
  return e instanceof Error ? e.message : String(e);
};
