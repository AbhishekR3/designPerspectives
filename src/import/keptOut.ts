/** What of `architecture/import/` stays out of git: the lines of its `.gitignore` (intake.ts), and the same as a test for a commit from dp (core/commitFiles.ts). */

/**
 * The handoff folder and the typed description hold excerpts of the code and of what a person wrote, which should not be committed by
 * accident. BMO's answers for the cards are sealed with this computer's key, so they are of no use on another. The import files and
 * reviews stay committable (they are the record of a review; `checkImport` keeps secrets out of them).
 */
export const IMPORT_GITIGNORE = ["handoff/", "handoff-description.txt", "files/*.source.txt", "bmo-suggestions.json"];

/** As git reads a line: "*" is any part of a name, a line with a "/" inside counts from the folder itself, "/" at the end is a folder with all in it. */
const LINES = IMPORT_GITIGNORE.map((line) => {
  const [folder, name] = [line.endsWith("/"), line.replace(/\/$/, "")];
  const text = name.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replaceAll("*", "[^/]*");
  return new RegExp(`^${name.includes("/") ? "" : "(?:.*/)?"}${text}${folder ? "/" : "$"}`, "i");
});

/** Whether a path, from the model folder, is one of those: also where the `.gitignore` is gone or was changed. */
export const keptOutOfGit = (rel: string): boolean => rel.toLowerCase().startsWith("import/") && LINES.some((re) => re.test(rel.slice("import/".length)));
