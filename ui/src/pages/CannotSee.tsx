/**
 * The last group of the Roles tab's matrix (SEC-04, Wave 19): what each role cannot see. A cell holds the entries of one role, a remove button
 * for each and a field to add one. It changes the same unsaved roles as the check boxes above it, so Save shows it in words with the rest.
 */

import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { asTag } from "../../../src/shared/text";
import { Visibility } from "../common/Visibility";
import { listSeen } from "../common/visibilityText";
import { isPickedFromList } from "../panels/tagText";
import type { RoleDef, RolesInfo } from "../types";

/** The longest entry a role file takes (`TAG_MAX` in core/roles.ts). */
const ENTRY_MAX = 200;

/** The order a role file has, so that taking an entry out and in again leaves no change behind. */
const inOrder = (list: readonly string[]) => [...list].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

function CannotSeeCell({
  role,
  roles,
  tags,
  editable,
  tellWho,
  onTyping,
  onChange,
}: {
  role: RoleDef;
  roles: readonly RoleDef[];
  tags: RolesInfo["tags"];
  editable: boolean;
  tellWho: boolean;
  onTyping(on: boolean): void;
  onChange(list: string[]): void;
}) {
  const [typed, setTyped] = useState("");
  /** What happened, for a screen reader; drawn too where the list itself does not show it. */
  const [said, setSaid] = useState<{ text: string; drawn: boolean }>({ text: "", drawn: false });
  const say = (text: string, drawn = false) => setSaid({ text, drawn });
  const options = useId();
  const cell = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  // The place of an entry just removed: its button is gone, so the next one (else the field) takes the keyboard.
  const removed = useRef<number | null>(null);
  useLayoutEffect(() => {
    const at = removed.current;
    if (at === null) return;
    removed.current = null;
    const buttons = cell.current?.querySelectorAll<HTMLButtonElement>("li button");
    (buttons?.[Math.min(at, buttons.length - 1)] ?? input.current)?.focus();
  }, [role.cannotSee]);

  const list = role.cannotSee;
  const unmatched = (entry: string) => !!tags && !tags.carried.includes(asTag(entry));
  const seen = tellWho ? listSeen(roles, role) : null;
  const typing = !!typed.trim();
  // Said again when the field goes away with what was typed in it: the role was removed elsewhere, or the person may not change it any more.
  useEffect(() => {
    if (!typing) return;
    onTyping(true);
    return () => onTyping(false);
  }, [typing, onTyping]);
  const add = (text: string) => {
    const entry = text.trim();
    setTyped("");
    if (!entry) return;
    // As dp compares them: "team: payments" is "Team: Payments".
    if (list.some((x) => asTag(x) === asTag(entry))) return say(`${entry} is in the list already.`, true);
    say(`${entry} added.${unmatched(entry) ? " It matches nothing now." : ""}`);
    onChange(inOrder([...list, entry]));
  };
  if (!editable && !list.length) return <span className="muted">Nothing</span>;
  return (
    <div className="cannot-see" ref={cell} data-testid={`cannot-see-${role.id}`}>
      {seen && <Visibility seen={seen} focusable testId={`cannot-see-by-${role.id}`} />}
      {/* The heads of the table are far above, or beside, what the window shows here. For the eye: every control below names the role itself. */}
      <span className="cannot-see-who small" aria-hidden="true">
        {role.name} cannot see
      </span>
      {list.length > 0 && (
        <ul aria-label={`${role.name} cannot see`}>
          {list.map((e, i) => (
            <li key={e} data-testid={`cannot-see-${role.id}-${e}`}>
              <span className="chip">
                {e}
                {editable && (
                  <button
                    type="button"
                    className="icon"
                    aria-label={`Remove ${e} from what ${role.name} cannot see`}
                    aria-describedby={unmatched(e) ? `${options}-${i}` : undefined}
                    title={`Remove ${e}`}
                    onClick={() => {
                      removed.current = i;
                      say(`${e} removed.`);
                      onChange(list.filter((x) => x !== e));
                    }}
                  >
                    ×
                  </button>
                )}
              </span>
              {unmatched(e) && (
                <span className="muted small" id={`${options}-${i}`} title="No element of the model has this tag now. The entry stays, and counts once one has it.">
                  {" "}
                  matches nothing now
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
      {editable && (
        // A half-typed entry: `data-typing` keeps the page from taking a key meant for it.
        <div data-typing={typing || undefined}>
          <input
            ref={input}
            list={options}
            value={typed}
            maxLength={ENTRY_MAX}
            placeholder="Add a tag…"
            aria-label={`Add to what ${role.name} cannot see`}
            aria-describedby="cannot-see-hint"
            onChange={(e) => {
              const v = e.target.value;
              setTyped(v);
              say("");
              if (isPickedFromList((e.nativeEvent as InputEvent).inputType) && tags?.offered.includes(v)) add(v);
            }}
            onKeyDown={(e) => {
              if (e.key !== "Enter") return;
              e.preventDefault();
              add(typed);
            }}
            // What is typed counts when the field is left, so that Save does not miss it.
            onBlur={() => add(typed)}
            data-testid={`cannot-see-input-${role.id}`}
          />
          <datalist id={options}>
            {(tags?.offered ?? [])
              .filter((t) => !list.some((x) => asTag(x) === asTag(t)))
              .map((t) => (
                <option key={t} value={t} />
              ))}
          </datalist>
          <span className={said.drawn ? "muted small" : "sr-only"} role="status">
            {said.text}
          </span>
        </div>
      )}
    </div>
  );
}

/** What the lists do and what they do not. Under the table, not in it: in a narrow window a cell across all columns has to be scrolled to be read. */
export function CannotSeeAbout() {
  return (
    <div className="cannot-see-about small muted" data-testid="cannot-see-about">
      <p>
        <strong>Left out for the role:</strong> the elements that have the tag, everything inside them, their lines, and what is only about them. The role is told that it does not see everything, and
        never what or how much.
      </p>
      <p>
        <strong>Not left out:</strong> words that people typed in texts the role can see, in comments and in reference notes. A tag on a line does nothing here. Whoever has the repository can read
        every file.
      </p>
      <p>A tag group value that a list names cannot be renamed or removed while it is in the list.</p>
    </div>
  );
}

/** The group itself: a row of cells. */
export function CannotSeeRows({
  roles,
  tags,
  editable,
  tellWho,
  onTyping,
  onChange,
}: {
  roles: readonly RoleDef[];
  tags: RolesInfo["tags"];
  editable: boolean;
  /** Say who sees what a list hides: people sign in here, and whoever looks gets the lists of all roles (not a person whose own role has one). */
  tellWho: boolean;
  /** Whether a tag is typed and not in a list yet. */
  onTyping(on: boolean): void;
  onChange(roleId: string, list: string[]): void;
}) {
  return (
    <tbody data-testid="cannot-see-group">
      <tr className="group-row">
        <th colSpan={roles.length + 1} scope="colgroup">
          Cannot see
        </th>
      </tr>
      <tr data-testid="cannot-see-row">
        <th scope="row">
          Tags the role cannot see
          <span className="muted small perm-text" id="cannot-see-hint">
            A tag, or a value of a tag group written as <code>Group: Value</code>.{editable && " Press Enter to add it."}
          </span>
        </th>
        {roles.map((r) => (
          <td key={r.id} className="small">
            <CannotSeeCell role={r} roles={roles} tags={tags} editable={editable} tellWho={tellWho} onTyping={onTyping} onChange={(list) => onChange(r.id, list)} />
          </td>
        ))}
      </tr>
    </tbody>
  );
}
