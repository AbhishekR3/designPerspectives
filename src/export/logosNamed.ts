/**
 * The logos of an export (MOD-23): the drawings of the technologies that its answers name, and of no others. They come from the file that the app
 * itself has (`static/assets/logos.json`), and the page reads them as an answer of their own (`LOGOS_ANSWER`).
 */
import fs from "node:fs";
import path from "node:path";
import { staticDir } from "../core/project.js";
import { isObj } from "../core/util.js";
import { logoOf, LOGOS_FILE, type LogoDrawings } from "../shared/logos.js";

/** Adds the IDs of the logos that stand beside the technologies in an answer: those in its `technologies` lists. */
export function logosNamed(value: unknown, into: Set<string>): void {
  if (Array.isArray(value)) for (const x of value) logosNamed(x, into);
  else if (isObj(value))
    for (const [k, x] of Object.entries(value)) {
      if (k !== "technologies" || !Array.isArray(x)) logosNamed(x, into);
      else
        for (const t of x) {
          const logo = typeof t === "string" ? logoOf(t) : null;
          if (logo) into.add(logo.id);
        }
    }
}

/** The drawings of these logos by ID, in the order of the IDs. Empty where the app is not built: the export then has the names alone. */
export function drawingsOf(ids: ReadonlySet<string>): LogoDrawings {
  const file = path.join(staticDir() ?? "", LOGOS_FILE);
  if (!ids.size || !staticDir() || !fs.existsSync(file)) return {};
  const all = JSON.parse(fs.readFileSync(file, "utf8")) as LogoDrawings;
  return Object.fromEntries([...ids].sort().flatMap((id) => (Object.hasOwn(all, id) ? [[id, all[id]!]] : [])));
}
