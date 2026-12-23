/**
 * The evidence without what the intake closes now (SEC-02, COD-17). A path closed after a scan is still in evidence.json, so
 * everything that shows or sends evidence (the analysis, the cards, BMO's digest) reads it through this one filter, and closing
 * a path takes effect at once, before the next scan.
 */

import type { Intake } from "./intake.js";
import type { Evidence } from "./scan.js";

/**
 * `evidence` with no fact, file, import edge, note or entry of `EvidenceAdditions` whose path `mustNotOpen` or `scope.exclude`
 * closes, or that `scope.include` leaves out (the rules of the scan's walk: a closed folder closes all below it). Pure; the
 * same object when nothing is closed.
 */
export function openOnly(_evidence: Evidence, _intake: Intake): Evidence {
  throw new Error("not built yet");
}
