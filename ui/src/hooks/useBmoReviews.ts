// What BMO said about the rows of started reviews (Wave 11). It is held above the pages (`Router.tsx`), so opening the home page or the
// settings, or closing the sheet, loses nothing; a reload and a sign-out forget it. Nothing of it is stored on the server.

import { useCallback, useMemo, useState } from "react";
import { keepAnswers, type KeptAnswer } from "../common/bmoReviewText";
import type { BmoRunResult } from "../types";

/** The answers of every project, as the page holds them. */
export interface BmoReviewStore {
  kept: readonly KeptAnswer[];
  keep(made: readonly KeptAnswer[]): void;
}

export function useBmoReviewStore(): BmoReviewStore {
  const [kept, setKept] = useState<readonly KeptAnswer[]>([]);
  const keep = useCallback((made: readonly KeptAnswer[]) => setKept((k) => keepAnswers(k, made)), []);
  return useMemo(() => ({ kept, keep }), [kept, keep]);
}

export interface BmoReviewsApi {
  /** The answers beside the rows of a review, for one version, in the order they came. */
  of(review: string, ref: string): KeptAnswer[];
  /** Keep the answer of a run that was asked about a review, in the version `ref` when the model was at `version`. */
  add(review: string, ref: string, version: string, result: BmoRunResult): void;
}

export function useBmoReviews({ kept, keep }: BmoReviewStore, project: string | null): BmoReviewsApi {
  return useMemo(
    () => ({
      of: (review, ref) => kept.filter((a) => a.project === project && a.review === review && a.ref === ref),
      add: (review, ref, version, result) => {
        if (result.output !== "text" || !result.review) return;
        const { scope, rows } = result.review;
        keep(rows.map((row) => ({ project, review, ref, version, part: scope, row, answer: result.answer })));
      },
    }),
    [kept, keep, project],
  );
}
