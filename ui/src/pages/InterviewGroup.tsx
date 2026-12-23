/** A group of questions of the guided import (COD-17): how far it is, what dp would write for each, and one press for those dp can back. */

import { useId, useRef } from "react";
import type { InterviewPage, InterviewSection } from "../types";
import { interviewPath } from "./importRoute";
import { pageMark, TAKES_DPS, takesDpsTexts } from "./interviewBmoText";
import { Refused, type View } from "./InterviewParts";
import { cardNames, cardsOf, groupText, isLeft, ownAnswerText, pageBody, pageState, pageWords, wouldText, type CardDraft } from "./interviewText";

/** From this many on, the list of a group starts folded. */
const GROUP_OPEN = 12;

/** "6 found, 4 not answered", what dp would write for each, and one press for all of them. Only where a group is several questions. */
export function GroupPanel({
  v,
  group,
  page,
  drafts,
  settle,
  next,
}: {
  v: View;
  group: string;
  /** The question on screen, if one is. */
  page: string | null;
  /** What stands in it and counts as an answer. */
  drafts: Readonly<Record<string, CardDraft>>;
  settle?(now: InterviewSection): boolean;
  next(now: InterviewSection): void;
}) {
  const { section, locked, busy, iv } = v;
  const box = useRef<HTMLElement>(null);
  const id = useId();
  const pages = section.pages.filter((p) => p.group === group);
  if (pages.length < 2 || pages.some((p) => p.rows)) return null;
  const title = section.groups.find((g) => g.id === group)?.title ?? "";
  const cards = pages.flatMap((p) => cardsOf(section, p));
  const all = pageBody(cards, drafts, true);
  // The question on screen alone is what its own Save is for.
  const some = !locked && !!all.body.approve;
  const dps = some && all.wrong.length === 0 && takesDpsTexts(all.body.approve, v.hints);
  const own = ownAnswerText(all.own);
  const at = `group:${group}`;
  const failed = iv.failed?.at === at ? iv.failed : null;
  const approve = () => {
    if (busy || !some) return;
    v.save({ body: all.body, at, answers: all.count, on: box, settle, next });
  };
  return (
    <section className="iv-group" aria-label={title} ref={box} data-testid={`iv-group-${group}`}>
      <div className="row wrap">
        <h3>{title}</h3>
        <span className="muted small">{groupText(cards)}</span>
        {some && all.wrong.length === 0 && (
          <button type="button" onClick={approve} aria-disabled={busy || undefined} aria-describedby={dps ? id : undefined} data-testid="iv-approve-all">
            Approve all of these ({all.count})
          </button>
        )}
      </div>
      {some && own && <p className="muted small">{own}</p>}
      {dps && (
        <p className="muted small" id={id} data-testid="iv-takes-dps">
          {TAKES_DPS}
        </p>
      )}
      {failed && <Refused failed={failed} onRetry={approve} />}
      <details className="import-details" open={pages.length <= GROUP_OPEN}>
        <summary>All of them</summary>
        <PageList v={v} pages={pages} page={page} />
      </details>
    </section>
  );
}

export function PageList({ v, pages, page = null }: { v: View; pages: readonly InterviewPage[]; page?: string | null }) {
  const { section } = v;
  const names = cardNames(pages.flatMap((p) => (p.rows ? [] : cardsOf(section, p))));
  return (
    <ul className="import-list iv-list">
      {pages.map((p) => {
        const cards = cardsOf(section, p);
        const one = !p.rows && cards.length === 1 ? cards[0]! : null;
        const proposal = one && isLeft(one) ? wouldText(one) : "";
        const mark = pageMark(section, p, v.hints);
        return (
          <li key={p.id} data-state={pageState(cards)}>
            <span>
              <button
                type="button"
                className={`link${p.id === page ? " active" : ""}`}
                aria-current={p.id === page ? "true" : undefined}
                onClick={() => void v.go(interviewPath(section.id, p.id), { replace: true })}
                data-testid={`iv-open-${p.id}`}
              >
                {(one && names.get(one.id)) ?? p.title}
              </button>
              {proposal && <span className="muted small"> · {proposal}</span>}
              {mark && <span className="pill-badge">{mark}</span>}
            </span>
            <span className="muted small">{pageWords(cards, p.rows)}</span>
          </li>
        );
      })}
    </ul>
  );
}
