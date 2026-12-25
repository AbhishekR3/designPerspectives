/**
 * "Is it followed?" on an accepted decision (Wave 11, REC-04): what dp's own rules find, and the way to ask BMO. Neither changes the
 * decision. Not in a static export.
 */

import { useRef } from "react";
import { ruleTitle } from "../common/rulesText";
import { isRuleId } from "../../../src/shared/rules";
import { followedText, isViolated, namedRuleNote, namedRules, NO_RULE, VIOLATED } from "../common/followText";
import { Icon } from "../common/icons";
import { useFindingTargets } from "../hooks/useFindingTargets";
import type { AppState, Decision, DesignReviewCheck } from "../types";

export interface Followed {
  /** dp's word for each decision that names a rule, once it is known. */
  checks: ReadonlyMap<string, DesignReviewCheck>;
  error: string | null;
  retry(): void;
  /** Absent: this person may not run BMO. */
  onAsk?(d: Decision): void;
  /** Absent where the pages are not offered. */
  onOpenFindings?(): void;
  onOpenRule?(rule: string): void;
  onOpenDiagram(key: string): void;
}

export function Violated() {
  return (
    <span className="dec-flag dec-violated" data-testid="decision-violated">
      <Icon name="warning" size={12} /> {VIOLATED}
    </span>
  );
}

export function FollowedSection({ d, state, canEdit, followed, onReveal }: { d: Decision; state: AppState; canEdit: boolean; followed: Followed; onReveal(id: string): void }) {
  const targets = useFindingTargets(state, onReveal, followed.onOpenDiagram);
  const named = namedRules(d.compliance).length > 0;
  const dp = named ? followed.checks.get(d.id) : undefined;
  // The Findings page lists what the rules of the project found, not what ran for this decision only.
  const heading = useRef<HTMLHeadingElement>(null);
  const listed = !!dp && dp.findings.some((f) => dp.rules.some((r) => r.id === f.rule && r.state === "on"));
  return (
    <section className="dec-followed" aria-labelledby="dec-followed-title" data-testid="decision-followed">
      <h3 id="dec-followed-title" ref={heading} tabIndex={-1}>
        Is it followed?
      </h3>
      {/* There before its text, so that dp's answer is read out when it comes. */}
      <div role="status">
        {named && !dp && !followed.error && <p className="muted">Checking…</p>}
        {dp && (
          <p data-testid="decision-followed-dp" data-state={dp.state}>
            <span className="muted">dp&apos;s own check: </span>
            {isViolated(dp) && <Icon name="warning" size={13} />} {followedText(dp)}
          </p>
        )}
      </div>
      {!named ? (
        <p>
          {NO_RULE}
          {canEdit && " Add one under Compliance."}
        </p>
      ) : !dp ? (
        followed.error && (
          <p className="error-text" role="alert">
            Could not ask what dp finds: {followed.error}{" "}
            <button
              type="button"
              className="small"
              onClick={() => {
                // The button goes with the error.
                heading.current?.focus();
                followed.retry();
              }}
            >
              Try again
            </button>
          </p>
        )
      ) : (
        <>
          {dp.findings.length > 0 && (
            <ul data-testid="decision-followed-findings">
              {dp.findings.map((f) => {
                const go = targets.reveal(f.target);
                return (
                  <li key={f.id}>
                    {f.title}
                    {f.acknowledged && <span className="muted small"> (acknowledged)</span>}{" "}
                    {go && (
                      <button type="button" className="chip link-chip" onClick={go} aria-label={`${targets.targetName(f.target)}, show it: ${f.title}`}>
                        {targets.targetName(f.target)}
                      </button>
                    )}
                  </li>
                );
              })}
              {dp.more > 0 && <li className="muted">and {dp.more} more</li>}
            </ul>
          )}
          {listed && followed.onOpenFindings && (
            <button type="button" className="link" onClick={followed.onOpenFindings}>
              Open the Findings page
            </button>
          )}
          {dp.reasons.length > 0 && (
            <>
              <span className="muted small">What dp could not check</span>
              <ul>
                {dp.reasons.map((r, i) => (
                  <li key={i}>{r}</li>
                ))}
              </ul>
            </>
          )}
          {dp.rules.map((r) => {
            const title = ruleTitle(r.id);
            const note = namedRuleNote(title, r.state);
            const open = followed.onOpenRule && isRuleId(r.id) ? () => followed.onOpenRule!(r.id) : null;
            return (
              <p key={r.id} className="small">
                {note ?? <span className="muted">Checked with the rule </span>}{" "}
                {open ? (
                  <button type="button" className="link small" onClick={open} aria-label={note ? `Show the rule: ${title}` : undefined} title={`${r.id}: show it on the Rules page`}>
                    {note ? "Show the rule" : title}
                  </button>
                ) : (
                  !note && title
                )}
              </p>
            );
          })}
        </>
      )}
      {followed.onAsk && (
        <p>
          <button type="button" className="small" onClick={() => followed.onAsk!(d)} data-testid="decision-ask-bmo">
            Ask BMO whether it is followed
          </button>
        </p>
      )}
    </section>
  );
}
