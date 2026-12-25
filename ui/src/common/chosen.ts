/** What a person chose in a control that saves at once: it shows until the model on screen holds it, or the save was refused. */

import { createContext, useContext, useEffect, useRef, useState } from "react";

/** Whether what is shown holds every edit made so far: false from the start of a save or an undo until its answer is on screen. */
export const SettledContext = createContext(true);

/**
 * `stored`: the value of the model on screen. `choose` shows another one while `saved` is on its way. A save can end on the value
 * that was there before (it was undone meanwhile), so what counts is that the model has settled, not that `stored` changed.
 */
export function useChosen<T>(stored: T): { value: T; choose(value: T, saved: Promise<boolean>): void } {
  const settled = useContext(SettledContext);
  const [chosen, setChosen] = useState<{ value: T } | null>(null);
  /** Saves on their way, and how many have ended. */
  const running = useRef(0);
  const [ended, setEnded] = useState(0);
  useEffect(() => {
    if (settled && running.current === 0) setChosen(null);
  }, [settled, ended, stored]);
  const choose = (value: T, saved: Promise<boolean>) => {
    setChosen({ value });
    running.current++;
    void saved.then((ok) => {
      running.current--;
      if (!ok && running.current === 0) setChosen(null);
      setEnded((n) => n + 1);
    });
  };
  return { value: chosen ? chosen.value : stored, choose };
}
