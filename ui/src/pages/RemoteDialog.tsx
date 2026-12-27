/**
 * The remote of a project's repository (DRF-07): a person who holds `push` proposes an address; one who may accept sets it and names the
 * saved token to use there, if any. "Test connection" asks the accepted address. Words and rules: `common/pushText.ts`.
 */

import { useEffect, useId, useRef, useState } from "react";
import { api } from "../api";
import { errorMessage, notify } from "../common/notify";
import {
  ACCEPT_MEANS,
  addressProblem,
  ASKING,
  chosenToken,
  LOOPBACK,
  NO_TOKEN,
  PROPOSE_MEANS,
  PROPOSED_NOTICE,
  SAME_ADDRESS,
  SET_FIRST,
  SET_NOTICE,
  SSH_KEYS,
  TAKEN_BACK_NOTICE,
  TAKES_BACK,
  testable,
  testResult,
  tokenChoice,
  tokenLabel,
} from "../common/pushText";
import { useUnsavedGuard } from "../common/useUnsavedGuard";
import { askRemote } from "../hooks/usePushStates";
import { Modal } from "../panels/formParts";
import type { PushState } from "../types";
import { Words } from "./PeopleTab";

export function RemoteDialog({
  project,
  name,
  state,
  address: initial,
  onSaved,
  onClose,
}: {
  project: string | null;
  name: string | null;
  state: PushState;
  address: string;
  onSaved(): void;
  onClose(): void;
}) {
  const [typed, setTyped] = useState(initial);
  const [picked, setPicked] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [testing, setTesting] = useState(false);
  const [test, setTest] = useState<ReturnType<typeof testResult> | null>(null);
  const running = useRef(false);
  const open = useRef(true);
  useEffect(() => {
    open.current = true;
    return () => void (open.current = false);
  }, []);
  const ids = { address: useId(), problem: useId(), token: useId(), means: useId(), same: useId() };
  const input = useRef<HTMLInputElement>(null);
  const errorRef = useRef<HTMLDivElement>(null);
  const testRef = useRef<HTMLDivElement>(null);

  const { canAccept, remote } = state;
  const address = typed.trim();
  const choice = tokenChoice(state.tokens, address);
  const token = chosenToken(choice, picked, state, address);
  const accepted = !!remote?.accepted && remote.address === address;
  // Proposing the address that is accepted already takes back what was proposed, and does nothing when nothing is.
  const takesBack = !canAccept && accepted && !!state.proposed;
  const same = !canAccept && accepted && !state.proposed;
  const mayTest = testable(state, address, picked);
  const dirty = typed !== initial || picked !== null;
  const confirmLeave = useUnsavedGuard(dirty, { scope: "dialog", message: "What you typed about the remote is not saved.", onDiscard: onClose });

  useEffect(() => {
    if (error) errorRef.current?.focus();
  }, [error]);
  useEffect(() => {
    // In view, without the focus: the status region says it, and the person may be somewhere else by now.
    if (test) testRef.current?.scrollIntoView({ block: "nearest" });
  }, [test]);

  const save = async () => {
    if (running.current || same) return;
    const wrong = addressProblem(address, state);
    setProblem(wrong);
    if (wrong) return input.current?.focus();
    running.current = true;
    setBusy(true);
    setError(null);
    try {
      if (canAccept) await api.acceptRemote(project, { address, credential: token || null });
      else await api.proposeRemote(project, address);
      notify.success(canAccept ? SET_NOTICE : takesBack ? TAKEN_BACK_NOTICE : PROPOSED_NOTICE);
      onSaved();
      if (open.current) onClose();
    } catch (e) {
      if (!open.current) notify.report(`dp did not save the remote. ${errorMessage(e)}`);
      else setError(errorMessage(e));
    } finally {
      running.current = false;
      setBusy(false);
    }
  };

  // An answer is about the address and the token that were chosen when it was asked for.
  const asked = useRef(0);
  const forgetTest = () => {
    setTest(null);
    asked.current++;
  };
  const testConnection = async () => {
    if (testing) return;
    const n = ++asked.current;
    const put = (t: ReturnType<typeof testResult>) => open.current && n === asked.current && setTest(t);
    setTesting(true);
    setTest(null);
    try {
      put(testResult(await askRemote(project, state, onSaved)));
    } catch (e) {
      put({ answered: false, text: errorMessage(e) });
    } finally {
      if (open.current) setTesting(false);
    }
  };

  const change = state.hasRemote ? "Change the remote" : "Set the remote";
  return (
    <Modal title={name ? `${change} of ${name}` : change} onClose={onClose} guard={confirmLeave} testId="remote-dialog">
      <form
        className="remote-form"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <div className="field">
          <label htmlFor={ids.address}>Address</label>
          <input
            ref={input}
            id={ids.address}
            type="text"
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            placeholder="https://host/path or user@host:path"
            value={typed}
            onChange={(e) => {
              setTyped(e.target.value);
              setProblem(null);
              setError(null);
              forgetTest();
            }}
            onBlur={() => setProblem(addressProblem(typed, state, true))}
            aria-invalid={!!problem}
            aria-describedby={problem ? ids.problem : undefined}
            data-testid="remote-address"
          />
          <span id={ids.problem} className="error-text" aria-live="polite" data-testid="remote-problem">
            {problem && <Words text={problem} />}
          </span>
        </div>
        {!problem && addressProblem(address, state, true) === LOOPBACK && (
          <p className="warn-note">
            <Words text={LOOPBACK} />
          </p>
        )}
        {canAccept && choice.kind === "choose" && (
          <div className="field">
            <label htmlFor={ids.token}>Saved token, for when git's own sign-in is refused</label>
            <select
              id={ids.token}
              value={token}
              onChange={(e) => {
                setPicked(e.target.value);
                forgetTest();
              }}
              data-testid="remote-token"
            >
              <option value="">{NO_TOKEN}</option>
              {choice.tokens.map((t) => (
                <option key={t.name} value={t.name} disabled={t.locked}>
                  {tokenLabel(t)}
                </option>
              ))}
            </select>
          </div>
        )}
        {canAccept && choice.kind === "ssh" && (
          <p className="muted small" data-testid="remote-ssh">
            {SSH_KEYS}
          </p>
        )}
        {canAccept && choice.kind === "none" && (
          <p className="muted small" data-testid="remote-no-token">
            dp uses git's own sign-in on the computer that runs it. No saved token is for {choice.host}: to use one, save it on the <a href="#/settings/credentials">Credentials page</a>.
          </p>
        )}
        <p className="muted small" id={ids.means} data-testid="remote-means">
          {canAccept ? ACCEPT_MEANS : PROPOSE_MEANS}
        </p>
        <div role="status" ref={testRef} className="push-said" data-testid="remote-test-result">
          {testing && mayTest === "yes" && <p className="muted">{ASKING}</p>}
          {mayTest === "set-first" && <p className="muted">{SET_FIRST}</p>}
          {test && (
            <p className={test.answered ? undefined : "error-text"}>
              <Words text={test.text} />
            </p>
          )}
        </div>
        {test?.output && (
          <pre className="commit-output" role="group" tabIndex={0} aria-label="What git printed" data-testid="remote-output">
            {test.output}
          </pre>
        )}
        <div role="alert" tabIndex={-1} ref={errorRef}>
          {error && (
            <p className="error-text push-said" data-testid="remote-error">
              <Words text={error} />
            </p>
          )}
        </div>
        {/* A press with the mouse does not take the focus from the field: what is said on leaving it would move the buttons from under the pointer. */}
        <div className="modal-actions" onMouseDown={(e) => e.preventDefault()}>
          {(same || takesBack) && (
            <span className="muted small" id={ids.same}>
              {same ? SAME_ADDRESS : TAKES_BACK}
            </span>
          )}
          <span className="spacer" />
          <button type="button" onClick={() => void confirmLeave().then((ok) => ok && onClose())} data-testid="remote-cancel">
            Cancel
          </button>
          {mayTest === "yes" && (
            <button type="button" onClick={() => void testConnection()} aria-disabled={testing} aria-busy={testing} data-testid="remote-test">
              Test connection
            </button>
          )}
          <button type="submit" className="primary" aria-disabled={busy || same} aria-busy={busy} aria-describedby={same || takesBack ? ids.same : ids.means} data-testid="remote-set">
            {canAccept ? "Set remote" : takesBack ? "Take the proposal back" : "Propose"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
