import type { AppearsIn } from "../../../src/shared/appearsIn";
import type { BacktrackQuery } from "../api";
import type { FieldHint } from "../common/findingsText";
import type { ContractsPanel } from "./ContractSection";
import type { Coupling } from "./CouplingSection";
import type { AppState, CatalogEntry, Diagram, Lens } from "../types";

export interface Common {
  state: AppState;
  diagram: Diagram;
  lens: Lens;
  mutate(fn: () => Promise<unknown>): Promise<boolean>;
  onSelect(sel: { type: "node" | "edge"; id: string } | null): void;
  /** Rename an element; its first rename after creation also makes its ID readable. */
  onRename(id: string, name: string): Promise<boolean>;
  /** Open the "Move to…" dialog (containers and components). */
  onMove(id: string): void;
  /** Add a copy of the element and show it selected (as Ctrl/Cmd+D does). */
  onDuplicate(id: string): void;
  /** Delete an element or a relationship: asked first, as the Delete key does. */
  onDeleteElement(id: string): void;
  onDeleteRelationship(id: string): void;
  /** Open a diagram; with `select`, the box or line is selected there once it has loaded (a box or line that is not there is ignored). */
  /** Answers false when the move did not happen (unsaved changes, answered "stay"). */
  onOpen(key: string, select?: { type: "node" | "edge"; id: string }): Promise<boolean>;
  /** The diagrams an element or a relationship appears in, in display order (the lists are shared: read them, do not change them). */
  appearsIn(id: string): readonly AppearsIn[];
  /** The IDs of the elements that use this element (MOD-02): sorted, empty for none. */
  usedBy(id: string): readonly string[];
  onReveal(elementId: string): void;
  /** Open a code file in the viewer, at the lines when given. */
  onOpenFile(path: string, lines?: { from: number; to: number }): void;
  /** Backtrack from a connector stage (0 = the data entering it) or a flow step. */
  /** Absent in an exported page: there is no code or history to read. */
  onBacktrack?(q: BacktrackQuery): void;
  /** Open a decision record on the decisions page. */
  onOpenDecision(id: string): void;
  /** Ask BMO to explain an element or a relationship (opens the BMO sheet). */
  /** Absent in a static export (no BMO). */
  onExplain?(target: { element?: string; relationship?: string }, name: string): void;
  /** Ask BMO to propose key code for an element (opens the BMO sheet). Absent in a static export. */
  onProposeKeyCode?(id: string, name: string): void;
  /** Open the BMO chat with this element or relationship referred to in its input. */
  onAsk?(target: { element?: string; relationship?: string }): void;
  /** The hub's shared catalog elements; null when this project is not in a hub with a catalog (or is the catalog). */
  catalog: CatalogEntry[] | null;
  /** Open the characteristics table of a system or a container; absent in a static export without it. */
  onOpenTable?(id: string): void;
  /** Open the page with what uses an element and what it uses. */
  onOpenDependencies(id: string): void;
  /** The figures of the Coupling section; absent in a static export without them. */
  coupling?: Coupling;
  /** What to write in an empty field, where the C4 basics found one. */
  hint: FieldHint;
  /** The contracts of the version shown (Wave 13). */
  contracts: ContractsPanel;
  /** How often the name field was asked for (0: not asked); see `useSelection`. */
  focusName: number;
}

export const sameKeys = <T>(a: T[], b: T[]) => JSON.stringify(a) === JSON.stringify(b);
