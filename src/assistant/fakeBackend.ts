/**
 * A fake backend for tests and end-to-end runs: canned answers by task ID, no model, no network. It records
 * every request, so a test can check exactly what would have been sent. Selected only by server options in
 * code, never from a request.
 */

import type { BmoCite, BmoReviewVerdict } from "../shared/types.js";
import { BmoError, type Backend, type BmoRequest } from "./backend.js";

export type FakeAnswer = string | ((req: BmoRequest) => string);

export interface FakeBackend extends Backend {
  /** Every request received, in order. */
  readonly calls: BmoRequest[];
}

export function fakeBackend(answers: Record<string, FakeAnswer>, id = "fake"): FakeBackend {
  const calls: BmoRequest[] = [];
  return {
    id,
    calls,
    run(req) {
      calls.push(req);
      if (req.signal?.aborted) return Promise.reject(new BmoError("backend", "The run was cancelled."));
      const a = req.task !== undefined && Object.prototype.hasOwnProperty.call(answers, req.task) ? answers[req.task] : undefined;
      if (a === undefined) return Promise.reject(new BmoError("backend", `The fake backend has no answer for task "${req.task ?? "(none)"}".`));
      try {
        const text = typeof a === "function" ? a(req) : a;
        return Promise.resolve({ text, usage: { inputTokens: Math.ceil((req.system.length + req.user.length) / 4), outputTokens: Math.ceil(text.length / 4) } });
      } catch (e) {
        return Promise.reject(e instanceof Error ? e : new Error(String(e)));
      }
    },
  };
}

interface FakeStatement {
  text: string;
  cites?: BmoCite[];
}

const withCites = (s: FakeStatement) => ({ text: s.text, cites: s.cites ?? [] });

/** The JSON text of an answer of `antipattern-review` or `check-decisions`: `entry` is a key of the prompt (`list:loop`, `note:god-container`) or the number of a decision. */
export function reviewAnswer(
  results: { entry: string; verdict: BmoReviewVerdict; statements?: FakeStatement[]; remedy?: FakeStatement; suggestion?: FakeStatement & { status: "superseded" | "deprecated" } }[],
  unknowns: string[] = [],
): string {
  return JSON.stringify({
    results: results.map(({ entry, verdict, statements = [], remedy, suggestion }) => ({
      entry,
      verdict,
      statements: statements.map(withCites),
      ...(remedy ? { remedy: withCites(remedy) } : {}),
      ...(suggestion ? { suggestion: { status: suggestion.status, ...withCites(suggestion) } } : {}),
    })),
    unknowns,
  });
}

/** The JSON text of an answer of `propose-ratings`. */
export function ratingsAnswer(ratings: { name: string; current: number | null; needed: number | null; statements?: FakeStatement[] }[], unknowns: string[] = []): string {
  return JSON.stringify({ ratings: ratings.map(({ statements = [], ...r }) => ({ ...r, statements: statements.map(withCites) })), unknowns });
}

/** The JSON text of an answer of `talk` (Wave 20): a question with `options` is a choice. */
export function talkAnswer(statements: FakeStatement[], questions: { text: string; options?: string[]; why?: FakeStatement; about?: string }[] = []): string {
  return JSON.stringify({
    statements: statements.map(withCites),
    questions: questions.map(({ text, options, why, about }) => ({
      text,
      kind: options ? "choice" : "text",
      options: options ?? [],
      why: withCites(why ?? { text: "" }),
      ...(about === undefined ? {} : { about }),
    })),
  });
}

/** The JSON text of a cited text answer (the citation contract), for canned answers in tests. */
export function citedAnswer(statements: FakeStatement[], unknowns: string[] = []): string {
  return JSON.stringify({ statements: statements.map(withCites), unknowns });
}
