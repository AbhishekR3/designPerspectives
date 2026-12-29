import { useEffect, useId, useRef, useState } from "react";
import type { TestingActions } from "../hooks/useTesting";
import type { TestingOptions, TestingState } from "../types";
import { LOG_FILE_TEXT } from "./callText";

/** A number of the settings, saved when it is left or on Enter. A refused or empty one goes back to what the server holds. */
function NumberSetting({ label, stored, min, max, save, testId }: { label: string; stored: number; min: number; max: number; save(n: number): Promise<boolean>; testId: string }) {
  const field = useRef<HTMLInputElement>(null);
  const [refusals, setRefusals] = useState(0);
  // The same input all the time, so that it keeps the focus.
  useEffect(() => {
    if (field.current) field.current.value = String(stored);
  }, [stored, refusals]);
  const commit = (input: HTMLInputElement) => {
    // The field shows what is stored: after a refusal the old number, and after a save the one dp made of it (12.5 seconds are 13).
    const back = () => setRefusals((times) => times + 1);
    const n = Number(input.value);
    if (input.value.trim() === "" || !Number.isFinite(n)) return back();
    if (n !== stored) void save(n).then(back);
  };
  return (
    <label className="field inline small">
      <span>
        {label} ({min} to {max})
      </span>
      <input
        ref={field}
        type="number"
        min={min}
        max={max}
        defaultValue={stored}
        onBlur={(e) => commit(e.currentTarget)}
        onKeyDown={(e) => e.key === "Enter" && commit(e.currentTarget)}
        data-testid={testId}
      />
    </label>
  );
}

/** The settings of System Testing for this project, in the dialog of the intercept points. */
export function TestingSettings({ testing, actions }: { testing: TestingState; actions: TestingActions }) {
  const [refused, setRefused] = useState<string | null>(null);
  // The switch shows what was chosen while it is being saved.
  const [choosing, setChoosing] = useState<boolean | null>(null);
  const about = useId();
  const { holdSeconds, maxHeld, logFile } = testing.options;
  const save = async (patch: Partial<TestingOptions>) => {
    setRefused(null);
    const why = await actions.setOptions(patch);
    setRefused(why);
    return why === null;
  };
  return (
    <div className="testing-settings" data-testid="testing-settings">
      <h3>Settings</h3>
      <NumberSetting label="A paused call goes on by itself after (whole seconds)" stored={holdSeconds} min={10} max={600} save={(n) => save({ holdSeconds: n })} testId="hold-seconds" />
      <NumberSetting label="Calls paused at once, at most" stored={maxHeld} min={1} max={200} save={(n) => save({ maxHeld: n })} testId="max-held" />
      <label className="check small">
        <input
          type="checkbox"
          checked={choosing ?? logFile}
          onChange={(e) => {
            setChoosing(e.target.checked);
            void save({ logFile: e.target.checked }).finally(() => setChoosing(null));
          }}
          aria-describedby={about}
          data-testid="log-file"
        />
        Write a log file
      </label>
      <p className="muted small" id={about}>
        {LOG_FILE_TEXT}
      </p>
      {testing.logProblem && (
        <p className="warn-note small" role="alert" data-testid="log-problem">
          Problem with the log file: {testing.logProblem}
        </p>
      )}
      {refused && (
        <p className="error-text small" role="alert" data-testid="testing-options-refused">
          {refused}
        </p>
      )}
    </div>
  );
}
