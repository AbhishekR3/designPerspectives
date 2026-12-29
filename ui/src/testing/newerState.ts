// Which of two answers of the server the testing mode shows (Wave 29). Pure.

import type { TestingState } from "../../../src/shared/types.js";

/**
 * Answers can arrive in another order than they were made in: the one with the higher version stays. A server that started again counts
 * again from the start, and shows that by an answer below `asked`, the version that the page had when it asked.
 */
export function newerState(shown: TestingState | null, got: TestingState, asked: number): TestingState {
  const ofNewServer = shown !== null && shown.version < asked;
  return shown && got.version <= shown.version && (got.version >= asked || ofNewServer) ? shown : got;
}
