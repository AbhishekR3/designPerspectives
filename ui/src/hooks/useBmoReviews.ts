// What BMO said about the rows of started reviews (Wave 11), kept while the app is open: closing the sheet loses nothing, a reload
// forgets it. Nothing of it is stored on the server.

import { useCallback, useState } from "react";
import { keepAnswers, type KeptAnswer } from "../common/bmoReviewText";
import type { BmoRunResult } from "../types";

export interface BmoReviewsApi {
  /** The answers beside the rows of a review, for one version, in the order they came. */
  of(review: string, ref: string): KeptAnswer[];
  /** Keep the answer of a run that was asked about a review, made in the version `ref` when the model was at `version`. */
  add(review: string, ref: string, version: string, result: BmoRunResult): void;
}

export function useBmoReviews(): BmoReviewsApi {
  const [kept, setKept] = useState<readonly KeptAnswer[]>([]);
  const add = useCallback((review: string, ref: string, version: string, result: BmoRunResult) => {
    if (result.output !== "text" || !result.review) return;
    const { scope, rows } = result.review;
    const { answer } = result;
    setKept((k) =>
      keepAnswers(
        k,
        rows.map((row) => ({ review, ref, version, part: scope, row, answer })),
      ),
    );
  }, []);
  const of = useCallback((review: string, ref: string) => kept.filter((a) => a.review === review && a.ref === ref), [kept]);
  return { of, add };
}
