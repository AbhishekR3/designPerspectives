/**
 * The addresses of the Import page and of the guided import (COD-17), as the `p=` part of the hash. Pure.
 *
 * | Page | Shows |
 * |---|---|
 * | `import` | the Import page |
 * | `import/c2`, `import/c3/<container>` | the Import page, open at "Bring in a level" |
 * | `import/interview` | the guided import, where the person left off |
 * | `import/interview/<section>` | one part of it (`about`, `c1`, `c3:<container>`): the list, the context, the build |
 * | `import/describe` | the Import page, at the box "Describe the system" |
 * | `import/talk`, `import/talk/<element>` | "Talk it through" (Wave 20), at the round of a part when one is named |
 * | `import/interview/<section>/<page>` | one question. For a page with a row per item, a card's ID opens that page at its row |
 *
 * The question's ID is everything after the section, so a `/` in it needs no escape. In the section only, `%` and `/` are
 * escaped. The rest is up to `URLSearchParams`.
 */

export type ImportLevelId = "c1" | "c2" | "c3";

export type ImportRoute =
  | { view: "page"; level: ImportLevelId | null; container: string | null; describe?: true }
  | { view: "interview"; section: string | null; page: string | null }
  | { view: "talk"; element: string | null };

const LEVELS: readonly string[] = ["c1", "c2", "c3"];
const INTERVIEW = "import/interview";
const TALK = "import/talk";
const DESCRIBE = "import/describe";

const escapeSection = (s: string): string => s.replace(/%/g, "%25").replace(/\//g, "%2F");
const readSection = (s: string): string => s.replace(/%2F/gi, "/").replace(/%25/g, "%");

/** What a page's address shows, or null when it is not one of the Import page's. An address dp does not know is the Import page itself. */
export function importRoute(page: string | null): ImportRoute | null {
  if (page !== "import" && !page?.startsWith("import/")) return null;
  if (page === INTERVIEW || page.startsWith(`${INTERVIEW}/`)) {
    const rest = page.slice(INTERVIEW.length + 1);
    const i = rest.indexOf("/");
    const section = i < 0 ? rest : rest.slice(0, i);
    return { view: "interview", section: section ? readSection(section) : null, page: (section && i >= 0 && rest.slice(i + 1)) || null };
  }
  if (page === TALK || page.startsWith(`${TALK}/`)) return { view: "talk", element: page.slice(TALK.length + 1) || null };
  if (page === DESCRIBE) return { view: "page", level: null, container: null, describe: true };
  const [, level, ...rest] = page.split("/");
  if (!level || !LEVELS.includes(level)) return { view: "page", level: null, container: null };
  return { view: "page", level: level as ImportLevelId, container: (level === "c3" && rest.join("/")) || null };
}

/** The address of a place (`importRoute` reads it back). */
export function importPagePath(r: ImportRoute): string {
  if (r.view === "interview") return [INTERVIEW, ...(r.section ? [escapeSection(r.section), ...(r.page ? [r.page] : [])] : [])].join("/");
  if (r.view === "talk") return r.element ? `${TALK}/${r.element}` : TALK;
  if (r.describe) return DESCRIBE;
  return ["import", ...(r.level ? [r.level, ...(r.level === "c3" && r.container ? [r.container] : [])] : [])].join("/");
}

/**
 * An address with a level opens the Import page at "Bring in a level", also when the page is on screen already. `picked`: the
 * address the page made itself when a level was picked on it, where nothing is to move.
 */
export const opensAtLevel = (r: Extract<ImportRoute, { view: "page" }>, picked: string | null): boolean => r.level !== null && importPagePath(r) !== picked;

/** The address of a part of the guided import, or of one of its questions. */
export const interviewPath = (section: string | null = null, page: string | null = null): string => importPagePath({ view: "interview", section, page });

/** The address of "Talk it through" (Wave 20), at the round of a part when one is named. */
export const talkPath = (element: string | null = null): string => importPagePath({ view: "talk", element });

/**
 * The place a page is for the question "is there unsaved work?": the Import page is one place whatever level is picked on it, so
 * picking one never asks about the answers typed above it. Each question of the guided import and each round of a talk is a place of its own.
 */
export const importPlace = (page: string | null): string | null => (importRoute(page)?.view === "page" ? "import" : page);
