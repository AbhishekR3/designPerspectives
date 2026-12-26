import { VISIBLE_ONLY } from "../../../src/shared/hidingWords";
import type { SeenBy } from "../types";
import { Icon } from "./icons";
import { SEEN_LABEL, type Seen } from "./visibilityText";

/** A shape for each state, so that none is told by its colour alone. */
const SEEN_ICON: Record<SeenBy, string> = { anyone: "eye", some: "people", you: "lock" };

/**
 * The one symbol for who sees a thing (SEC-08): Anyone, Only some or Only you, with that name beside it. Its tooltip and what a screen
 * reader says are the same sentence (common/visibilityText.ts). Draw it only where people sign in.
 * `focusable`: the sentence names the roles, which nothing else on the page does, so the keyboard stops here and gets the tooltip too.
 */
export function Visibility({ seen, focusable = false, testId }: { seen: Seen; focusable?: boolean; testId?: string }) {
  return (
    <span className={`seen-by seen-${seen.state}`} role="img" aria-label={seen.words} tabIndex={focusable ? 0 : undefined} data-tip={seen.words} data-testid={testId} data-seen={seen.state}>
      <Icon name={SEEN_ICON[seen.state]} size={12} />
      {SEEN_LABEL[seen.state]}
    </span>
  );
}

/** One of the two sentences on what a person's role leaves out near a thing (HIDDEN_LINKS, HIDDEN_STEPS): never how many, which or where. */
export function HiddenNote({ words, testId }: { words: string; testId: string }) {
  return (
    <p className="hidden-note small" data-testid={testId}>
      <Icon name="eyeOff" size={13} /> {words.charAt(0).toUpperCase() + words.slice(1)}
    </p>
  );
}

/**
 * "visible parts only", beside a total or a count that is made of what the person's role shows (Wave 19). It stands there whenever their role
 * has a "Cannot see" list, whether or not this figure misses anything: whether it does would already say something.
 */
export function VisibleOnly({ on, testId = "visible-only" }: { on: boolean; testId?: string }) {
  return on ? (
    <span className="visible-only" data-testid={testId}>
      {VISIBLE_ONLY}
    </span>
  ) : null;
}
