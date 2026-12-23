/**
 * What happens after a save in the guided import (COD-17), pure. The answer can come a second later, when the question that was
 * saved is not on screen any more or the person wants to be somewhere else. Three rules, for every view that saves:
 *
 * - dp goes on by itself only from the view that saved, once that view has taken in what is stored;
 * - a move the person makes meanwhile waits for the save, so it never asks about text that is on its way, and is made instead;
 * - a refused save makes no move: the text and the reason stay on screen.
 */

export type Done<T, F> = { ok: true; value: T } | { ok: false; failed: F };

export interface HeldMoves {
  /** True: a save runs, and `go` is called once it is stored (`drop`: it was refused, or another move came after this one). */
  hold(go: () => void, drop?: () => void): boolean;
  /** A save begins. False: one runs already. */
  begin(): boolean;
  /** It ended: the move that waits, if any. */
  end(): { go(): void; drop(): void } | null;
}

export function heldMoves(): HeldMoves {
  let saving = false;
  let waiting: { go(): void; drop(): void } | null = null;
  return {
    hold(go, drop = () => undefined) {
      if (!saving) return false;
      waiting?.drop();
      waiting = { go, drop };
      return true;
    },
    begin() {
      if (saving) return false;
      return (saving = true);
    },
    end() {
      const w = waiting;
      saving = false;
      waiting = null;
      return w;
    },
  };
}

export interface SaveSteps<T, F> {
  send(): Promise<Done<T, F>>;
  /** Stored, wherever the person is now. */
  stored(value: T): void;
  /** The view that saved is still on screen. */
  here(): boolean;
  /** The view takes in what is stored. False: it holds more that is not saved, so it stays. */
  settle(value: T): boolean;
  next(value: T): void;
  refused(failed: F): void;
  /** A dialog is open: nothing moves below it. */
  asking(): boolean;
}

/** True when it was stored. */
export async function runSave<T, F>(moves: HeldMoves, s: SaveSteps<T, F>): Promise<boolean> {
  if (!moves.begin()) return false;
  const r = await s.send();
  const held = moves.end();
  if (!r.ok) {
    held?.drop();
    if (s.here()) s.refused(r.failed);
    return false;
  }
  s.stored(r.value);
  const here = s.here();
  const settled = here && s.settle(r.value);
  if (held) held.go();
  else if (settled && !s.asking()) s.next(r.value);
  return true;
}
