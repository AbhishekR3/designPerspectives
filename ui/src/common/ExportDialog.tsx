/**
 * "Export the project as a page…" (PRO-18): one HTML file of the whole project, for people who cannot run dp. Three steps in one dialog: what
 * goes in, the wait while dp makes it, and the report of what is in it, with the download. The file is the one that was reported, and it is
 * given only when every text in it that may be a secret was ticked. The words and rules are in exportText.ts and exportFields.ts.
 *
 * What was chosen stays while the dialog is open; ticks belong to one report. Closing the dialog ends what dp makes for it.
 */

import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { isoDay } from "../../../src/shared/decisionAlerts";
import { api } from "../api";
import { saveBlob } from "../canvas/picture";
import { Modal } from "../panels/formParts";
import type { RecentVersion } from "../preferences";
import { EXPORT_WITH, EXPORT_WITHOUT, type AppState, type ExportConcern, type ExportMade, type RoleDef, type ShownThread } from "../types";
import { formatSize } from "./Attachments";
import { codeSpans } from "./codeSpans";
import { CopyButton } from "./CopyButton";
import { exportFields, type ExportField, type ExportGo } from "./exportFields";
import {
  askOf,
  asksForRole,
  CAN_ADD,
  changed,
  changeText,
  chosen,
  countLines,
  draftNote,
  firstChoices,
  firstDay,
  FOLDER,
  folderCommand,
  missingIn,
  moreText,
  needsRole,
  noneOf,
  notInIt,
  openTicks,
  ROLE,
  sameReason,
  versionOf,
  versionText,
  wayOut,
  WITH_WORDS,
  WITHOUT_WORDS,
  type ExportChange,
  type ExportChoices,
} from "./exportText";
import { errorMessage } from "./notify";
import { gitRefs } from "./versions";

const OTHER = "__other";

/** Why there is no page: what the server said, or what is still missing in a field. `here`: the focus is in that field already, so nothing else would read it out. */
type Refusal = { field: "typed" | "role" | null; text: string; here: boolean };
type Step = { at: "choose" } | { at: "making" } | { at: "report"; made: ExportMade };

export function ExportDialog({
  state,
  project,
  recent,
  threads,
  onGo,
  onClose,
}: {
  state: AppState;
  project: string | null;
  recent: readonly RecentVersion[];
  threads: readonly ShownThread[];
  /** Open what a text of the report is about. The dialog is to close first. */
  onGo(to: ExportGo): void;
  onClose(): void;
}) {
  const [step, setStep] = useState<Step>({ at: "choose" });
  /** The day it is for the person who opened this. */
  const [today] = useState(() => isoDay());
  const [choices, setChoices] = useState<ExportChoices>(() => firstChoices(state.model.ref, today));
  /** The day is as the person set it, also when that is none: it does not follow the version any more. */
  const ownDay = useRef(false);
  const [roles, setRoles] = useState<RoleDef[]>([]);
  const [rolesProblem, setRolesProblem] = useState<string | null>(null);
  /** The version that the server asked for a role for, though none of the roles as they are now needs one. */
  const [roleWanted, setRoleWanted] = useState<string | null>(null);
  const [refusal, setRefusal] = useState<Refusal | null>(null);
  /** What has just happened, in the line that is read out. */
  const [said, setSaid] = useState("");
  const uid = useId();
  const roleAsked = needsRole(roles) || roleWanted === versionOf(choices);

  /** Where the focus goes once the next step is on screen: what had it is gone then. */
  const goesTo = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (goesTo.current === null) return;
    document.getElementById(`${uid}-${goesTo.current}`)?.focus();
    goesTo.current = null;
  });

  /** The request on its way: a new one, Cancel and the end of the dialog end it. */
  const running = useRef<AbortController | null>(null);
  const start = (): AbortController => {
    running.current?.abort();
    return (running.current = new AbortController());
  };
  useEffect(() => () => running.current?.abort(), []);

  const roleReads = useRef(0);
  const readRoles = () => {
    const mine = ++roleReads.current;
    api.roles(project).then(
      (r) => {
        if (mine !== roleReads.current) return;
        setRoles(r.roles);
        setRolesProblem(null);
      },
      // Said at the field, which is there only when a role is needed: the server asks for one itself then.
      (e) => mine === roleReads.current && setRolesProblem(errorMessage(e)),
    );
  };
  useEffect(() => {
    const reads = roleReads;
    readRoles();
    return () => void reads.current++;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when the dialog opens; a refusal reads them again
  }, []);

  const change = (to: Partial<ExportChoices>) => {
    if (to.date !== undefined && to.date !== choices.date) ownDay.current = true;
    setChoices((c) => {
      const next = { ...c, ...to };
      return ownDay.current ? next : { ...next, date: firstDay(versionOf(next), today) };
    });
    // What was said is about the choices as they were.
    setRefusal(null);
    setSaid("");
  };
  const backTo = (focus: string, says = "") => {
    running.current?.abort();
    goesTo.current = focus;
    setSaid(says);
    setStep({ at: "choose" });
  };
  const refuse = (text: string, field: "typed" | "role" | null) => {
    setRefusal({ text, field, here: field !== null && document.activeElement?.id === `${uid}-${field}` });
    backTo(field ?? "refusal");
  };

  const make = async () => {
    const missing = missingIn(choices, roleAsked);
    if (missing) return refuse(missing.text, missing.field);
    const mine = start();
    setRefusal(null);
    setSaid("");
    goesTo.current = "cancel";
    setStep({ at: "making" });
    try {
      const made = await api.exportMake(askOf(choices, roleAsked), mine.signal);
      if (mine.signal.aborted) return;
      goesTo.current = "report";
      setStep({ at: "report", made });
    } catch (e) {
      if (mine.signal.aborted) return;
      const text = errorMessage(e);
      const role = asksForRole(text);
      if (role) {
        setRoleWanted(versionOf(choices));
        readRoles();
        change({ role: "" });
      }
      refuse(text, role ? "role" : null);
    }
  };
  const cancel = () => backTo("make", "Stopped. Nothing was made.");
  const choose = (to: ExportChange) => {
    change(changed(choices, to));
    backTo("leaveOut" in to ? `without-${to.leaveOut}` : `with-${"putIn" in to ? to.putIn : to.takeOut}`, changeText(to));
  };

  return (
    <Modal title="Export the project as a page" onClose={onClose} wide testId="export-page" describedBy={step.at === "choose" ? `${uid}-about` : undefined}>
      {/* Always there, so that a screen reader hears what is written into it. */}
      <p className="export-said" role="status" data-testid="export-said">
        {step.at === "making" ? "dp is making the page. That can take half a minute." : said}
      </p>
      {step.at === "choose" && (
        <Choose
          uid={uid}
          state={state}
          recent={recent}
          roles={roles}
          rolesProblem={rolesProblem}
          roleAsked={roleAsked}
          choices={choices}
          refusal={refusal}
          onChange={change}
          onMake={() => void make()}
          onClose={onClose}
        />
      )}
      {step.at === "making" && (
        <>
          <p className="muted">
            <span className="spinner" aria-hidden="true" /> Then you see what is in it, before you download anything. Closing this window stops it too.
          </p>
          <div className="modal-actions">
            <button id={`${uid}-cancel`} onClick={cancel} data-testid="export-cancel">
              Cancel
            </button>
          </div>
        </>
      )}
      {step.at === "report" && (
        <Report
          key={step.made.hash}
          uid={uid}
          made={step.made}
          state={state}
          threads={threads}
          choices={choices}
          roleAsked={roleAsked}
          start={start}
          onGo={onGo}
          onChoose={choose}
          onBack={() => backTo("make")}
          onAgain={() => void make()}
        />
      )}
    </Modal>
  );
}

// ---- 1: what goes in

function Choose({
  uid,
  state,
  recent,
  roles,
  rolesProblem,
  roleAsked,
  choices,
  refusal,
  onChange,
  onMake,
  onClose,
}: {
  uid: string;
  state: AppState;
  recent: readonly RecentVersion[];
  roles: readonly RoleDef[];
  /** Why the roles could not be read. */
  rolesProblem: string | null;
  roleAsked: boolean;
  choices: ExportChoices;
  refusal: Refusal | null;
  onChange(to: Partial<ExportChoices>): void;
  onMake(): void;
  onClose(): void;
}) {
  const note = draftNote(state);
  const refs = state.git ? gitRefs(state, recent, [state.model.ref, choices.version]) : [];
  const git = versionOf(choices) !== "main";
  const wrong = (field: "typed" | "role") => (refusal?.field === field ? { "aria-invalid": true, "aria-describedby": `${uid}-refusal` } : {});
  const roleAbout = refusal?.field === "role" ? `${uid}-refusal` : `${uid}-role-about`;
  const why = (field: "typed" | "role" | null) =>
    refusal?.field === field && (
      <p className={field === null ? "warn-note" : "field-error"} id={`${uid}-refusal`} role={refusal.here ? "alert" : undefined} tabIndex={-1} data-testid="export-refusal">
        <span>{codeSpans(refusal.text)}</span>
      </p>
    );
  const pickVersion = (value: string) => {
    if (value === OTHER) return onChange({ typed: "" });
    onChange({ version: value, typed: null });
  };
  return (
    <form
      className="export-form"
      onSubmit={(e) => {
        e.preventDefault();
        onMake();
      }}
    >
      <p className="muted" id={`${uid}-about`}>
        You get one file that opens in any browser, without dp and without a server. People can look at everything in it and change nothing. Before you download it, you see what is in it.
      </p>
      {why(null)}
      {note && <p data-testid="export-draft-note">{note}</p>}
      <div className="export-fields">
        {state.git ? (
          <div className="field">
            <label htmlFor={`${uid}-version`}>Version</label>
            <select id={`${uid}-version`} value={choices.typed === null ? choices.version : OTHER} onChange={(e) => pickVersion(e.target.value)} data-testid="export-version">
              <option value="main">Main model, as it is now</option>
              <optgroup label="Git">
                {refs.map((r) => (
                  <option key={r} value={`ref:${r}`}>
                    Git: {r}
                  </option>
                ))}
                <option value={OTHER}>Other…</option>
              </optgroup>
            </select>
          </div>
        ) : (
          <div className="field">
            <span>Version</span>
            <p data-testid="export-version-main">Main model, as it is now</p>
          </div>
        )}
        {choices.typed !== null && (
          <div className="field">
            <label htmlFor={`${uid}-typed`}>Branch, tag or commit</label>
            <input
              id={`${uid}-typed`}
              value={choices.typed}
              placeholder="For example v1.0 or a1b2c3d"
              spellCheck={false}
              autoComplete="off"
              onChange={(e) => onChange({ typed: e.target.value })}
              {...wrong("typed")}
              data-testid="export-typed"
            />
            {why("typed")}
          </div>
        )}
        {roleAsked && (
          <div className="field">
            <label htmlFor={`${uid}-role`}>Role it is for</label>
            <select
              id={`${uid}-role`}
              value={choices.role}
              onChange={(e) => onChange({ role: e.target.value })}
              {...wrong("role")}
              aria-describedby={rolesProblem ? `${roleAbout} ${uid}-roles-problem` : roleAbout}
              data-testid="export-role"
            >
              <option value="">Choose a role…</option>
              {roles.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </select>
            {why("role") || (
              <span className="muted small" id={`${uid}-role-about`}>
                What this role cannot see is left out.
              </span>
            )}
            {rolesProblem && (
              <p className="field-error" id={`${uid}-roles-problem`}>
                The roles could not be read: {rolesProblem}
              </p>
            )}
          </div>
        )}
        <div className="field">
          <label htmlFor={`${uid}-date`}>Day the page shows</label>
          <input id={`${uid}-date`} type="date" value={choices.date} onChange={(e) => onChange({ date: e.target.value })} aria-describedby={`${uid}-date-about`} data-testid="export-date" />
          <span className="muted small" id={`${uid}-date-about`}>
            {git ? "Empty: the day of the commit." : "Empty: it shows none."}
          </span>
        </div>
      </div>
      <fieldset className="export-choices">
        <legend>Put in as well</legend>
        {CAN_ADD.map((name) => (
          <label className="check" key={name}>
            <input
              type="checkbox"
              id={`${uid}-with-${name}`}
              checked={choices.with.includes(name)}
              onChange={(e) => onChange({ with: chosen(EXPORT_WITH, choices.with, name, e.target.checked) })}
              data-testid={`export-with-${name}`}
            />
            <span>
              {WITH_WORDS[name].label} <span className="muted small">{WITH_WORDS[name].about}</span>
            </span>
          </label>
        ))}
      </fieldset>
      <fieldset className="export-choices many">
        <legend>Leave out</legend>
        {EXPORT_WITHOUT.map((name) => (
          <label className="check" key={name}>
            <input
              type="checkbox"
              id={`${uid}-without-${name}`}
              checked={choices.without.includes(name)}
              onChange={(e) => onChange({ without: chosen(EXPORT_WITHOUT, choices.without, name, e.target.checked) })}
              data-testid={`export-without-${name}`}
            />
            <span>{WITHOUT_WORDS[name].label}</span>
          </label>
        ))}
      </fieldset>
      <AsFolder root={state.root} choices={choices} roleAsked={roleAsked} />
      <div className="modal-actions">
        <button type="button" onClick={onClose} data-testid="export-close">
          Close
        </button>
        <button type="submit" className="primary" id={`${uid}-make`} data-testid="export-make">
          Make the page
        </button>
      </div>
    </form>
  );
}

/** The same as a folder, which the app does not make: the command for it. */
function AsFolder({ root, choices, roleAsked, allowed }: { root: string; choices: ExportChoices; roleAsked: boolean; allowed?: readonly string[] }) {
  const command = folderCommand(root, choices, roleAsked, allowed);
  return (
    // It stands at the foot: what unfolds is brought into sight.
    <details className="export-folder" onToggle={(e) => e.currentTarget.open && e.currentTarget.scrollIntoView({ block: "nearest" })} data-testid="export-folder">
      <summary>As a folder, for a web server</summary>
      <p className="muted small">
        A command makes the same as a folder of files. Run it in a terminal on this computer, with the name of a new folder in place of <code>{FOLDER}</code>
        {roleAsked && !choices.role && (
          <>
            {" "}
            and a role in place of <code>{ROLE}</code>
          </>
        )}
        . It shows what is in the export first, and says how to write it.
      </p>
      <div className="export-command">
        <code className="handoff-line" tabIndex={0} role="group" aria-label="The command" data-testid="export-command">
          {command}
        </code>
        <CopyButton text={command} testId="export-copy" />
      </div>
    </details>
  );
}

// ---- 3: what is in it, and the download

function Report({
  uid,
  made,
  state,
  threads,
  choices,
  roleAsked,
  start,
  onGo,
  onChoose,
  onBack,
  onAgain,
}: {
  uid: string;
  made: ExportMade;
  state: AppState;
  threads: readonly ShownThread[];
  choices: ExportChoices;
  roleAsked: boolean;
  start(): AbortController;
  onGo(to: ExportGo): void;
  onChoose(to: ExportChange): void;
  onBack(): void;
  onAgain(): void;
}) {
  const { report, name } = made;
  const { refused, leftOut } = report;
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  /** Download was pressed while a tick was missing. */
  const [told, setTold] = useState(false);
  const [busy, setBusy] = useState(false);
  const [saves, setSaves] = useState(0);
  const [failed, setFailed] = useState<string | null>(null);
  /** dp gives the file once; it stays here for as long as the report does. */
  const file = useRef<Blob | null>(null);
  const fields = useMemo(() => exportFields(refused, state, report.version, threads), [refused, state, report.version, threads]);
  const why = sameReason(fields);
  const open = openTicks(refused.length, ticked.size);
  const size = formatSize(report.bytes);
  const some = report.mayNotLeave.filter((c) => c.count > 0);
  const none = noneOf(report.mayNotLeave);
  const tick = (field: string, on: boolean) => {
    const next = new Set(ticked);
    if (on) next.add(field);
    else next.delete(field);
    setTicked(next);
    if (!openTicks(refused.length, next.size)) setTold(false);
  };
  const download = async () => {
    if (busy) return;
    if (open) {
      setTold(true);
      const first = refused.findIndex((r) => !ticked.has(r.field));
      document.getElementById(`${uid}-tick-${first}`)?.focus();
      return;
    }
    if (file.current === null) {
      const mine = start();
      setBusy(true);
      try {
        file.current = await api.exportFile({ hash: made.hash, allow: refused.map((r) => r.field) }, mine.signal);
      } catch (e) {
        if (!mine.signal.aborted) setFailed(errorMessage(e));
        return;
      } finally {
        setBusy(false);
      }
      if (mine.signal.aborted) return;
    }
    saveBlob(file.current, name);
    setSaves((n) => n + 1);
  };
  const status = told && open ? open : saves ? `${saves > 1 ? `Saved again (${saves} times). ` : ""}Your browser saves it as “${name}”. dp keeps no copy.` : "";
  return (
    <div className="export-report">
      <div className="export-head">
        <h3 id={`${uid}-report`} tabIndex={-1}>
          What you would pass on
        </h3>
        <p>
          One file of {size}, for any browser. {versionText(report)}
        </p>
        {report.largeForMail && <p className="muted small">Many mail servers refuse a file as large as this.</p>}
      </div>
      {fields.length > 0 && (
        <section className="export-secrets" aria-labelledby={`${uid}-secrets`} data-testid="export-secrets">
          <h4 id={`${uid}-secrets`}>{fields.length === 1 ? "One text may be a secret" : `${fields.length} texts may be secrets`}</h4>
          <p>
            {why && `${fields.length === 1 ? "It" : "Each"} ${why}. `}
            Look at {fields.length === 1 ? "it" : "each of them"} before you tick it: everybody who gets the page can read it.
            {fields.some((f) => f.go) && " A name leads to the text, and closes this window."}
          </p>
          <ul>
            {fields.map((f, i) => (
              <SecretField key={f.field} id={`${uid}-tick-${i}`} field={f} reason={why === null} on={ticked.has(f.field)} onTick={(on) => tick(f.field, on)} onGo={onGo} />
            ))}
          </ul>
        </section>
      )}
      <section aria-labelledby={`${uid}-leave`}>
        <h4 id={`${uid}-leave`}>Check before you share it</h4>
        {some.length > 0 && (
          <div className="export-concerns">
            {some.map((c) => (
              <Concern key={c.heading} concern={c} choices={choices} onChoose={onChoose} />
            ))}
          </div>
        )}
        {none && <p className="muted small">{none}</p>}
      </section>
      <section aria-labelledby={`${uid}-in`} data-testid="export-in">
        <h4 id={`${uid}-in`}>In the page</h4>
        <ul>
          {countLines(report.counts).map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      </section>
      <section aria-labelledby={`${uid}-for`} data-testid="export-for">
        <h4 id={`${uid}-for`}>Who it is for</h4>
        <ul>
          {report.audience.lines.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      </section>
      <section aria-labelledby={`${uid}-out`} data-testid="export-out">
        <h4 id={`${uid}-out`}>Not in the page</h4>
        <ul>
          {leftOut.byChoice.map((l) => (
            <li key={l.name}>
              {l.what} <span className="muted small">your choice</span>
            </li>
          ))}
          {notInIt(leftOut).map(({ what, add }) => (
            <li key={what}>
              {what}
              {add && (
                <>
                  {" "}
                  <button className="link" onClick={() => onChoose({ putIn: add })} aria-label={`Put it in: ${WITH_WORDS[add].label}`} data-testid={`export-put-in-${add}`}>
                    Put it in
                  </button>
                </>
              )}
            </li>
          ))}
        </ul>
        {leftOut.stillIn.length > 0 && (
          <>
            <h5>Still in it</h5>
            <ul>
              {leftOut.stillIn.map(({ what, leaveOut }) => (
                <li key={what}>
                  {what}
                  {leaveOut && (
                    <>
                      {" "}
                      <button className="link" onClick={() => onChoose({ leaveOut })}>
                        {WITHOUT_WORDS[leaveOut].offer}
                      </button>
                    </>
                  )}
                </li>
              ))}
            </ul>
          </>
        )}
      </section>
      <AsFolder root={state.root} choices={choices} roleAsked={roleAsked} allowed={[...ticked]} />
      <div className="modal-actions export-actions">
        <p className="small" role="status" data-testid="export-status">
          {status}
        </p>
        {failed !== null && (
          <p className="error-text small" role="alert" data-testid="export-failed">
            {codeSpans(failed)}
          </p>
        )}
        <button onClick={onBack} data-testid="export-back">
          Back
        </button>
        {/* One button through all of it, so that the focus stays on it. While it waits for ticks it says for which. */}
        <button
          className="primary"
          aria-disabled={(!!open && failed === null) || busy}
          aria-describedby={open && failed === null ? `${uid}-secrets` : undefined}
          aria-busy={busy}
          onClick={() => (failed === null ? void download() : onAgain())}
          data-testid="export-download"
        >
          {failed !== null ? "Make it again" : saves ? "Download again" : "Download"}
        </button>
      </div>
    </div>
  );
}

/** One kind of thing that may not be meant to leave: the first of them, and what can be done. */
function Concern({ concern: c, choices, onChoose }: { concern: ExportConcern; choices: ExportChoices; onChoose(to: ExportChange): void }) {
  const { offer, text } = wayOut(c, choices);
  const more = moreText(c);
  return (
    <div className={`export-concern${c.examples.length > 8 ? " long" : ""}`} data-testid={`export-concern-${c.leaveOut ?? "none"}`}>
      <div className="export-concern-head">
        <h5>
          {c.heading} <span className="muted">{c.count}</span>
        </h5>
        {offer && (
          <button className="small" onClick={() => onChoose(offer.change)} data-testid="export-leave-out">
            {offer.label}
          </button>
        )}
      </div>
      <ul className="small">
        {c.examples.map((x, i) => (
          <li key={i}>{x}</li>
        ))}
        {more && <li className="muted">{more}</li>}
      </ul>
      {text && <p className="muted small">{text}</p>}
    </div>
  );
}

/** A text that may be a secret: which one it is, and the tick that lets it into the page. */
function SecretField({ id, field: f, reason, on, onTick, onGo }: { id: string; field: ExportField; reason: boolean; on: boolean; onTick(on: boolean): void; onGo(to: ExportGo): void }) {
  const lead = (text: string) =>
    f.go ? (
      <button className="link" onClick={() => onGo(f.go!)} data-testid="export-field-link">
        {text}
      </button>
    ) : (
      text
    );
  return (
    <li>
      <div id={`${id}-what`}>
        {f.of === null ? (
          lead(f.what)
        ) : (
          <>
            {f.what} of {lead(f.of)}
          </>
        )}
        {f.vague && <code className="muted small"> {f.field}</code>}
        {reason && <span className="muted small"> {f.reason}</span>}
      </div>
      <label className="check">
        <input type="checkbox" id={id} checked={on} onChange={(e) => onTick(e.target.checked)} aria-describedby={`${id}-what`} data-testid="export-tick" />
        Leave it in, it is no secret
      </label>
    </li>
  );
}
