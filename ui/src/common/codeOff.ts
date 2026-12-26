/**
 * A project without its code (HUB-04): what a place that speaks about the code folder says, and whether it offers what needs the
 * code. The reason is the server's sentence (`state.codeOff`, `diagram.code.off`, the backtrack answer's `codeOff`). A static
 * export keeps its own words.
 */

import { createContext, useContext } from "react";

/** The project's reason, or null while the code folder can be used. App provides it (null in a static export). */
export const CodeOffContext = createContext<string | null>(null);
export const useCodeOff = (): string | null => useContext(CodeOffContext);

export const NO_CODE = "There is no code to read.";

/** What the code diagram's panel says when there is no code for the version shown, or null when there is. */
export function codePanelNote(code: { hasRoot: boolean; off?: string }, codeOff: string | null, exported: boolean): string | null {
  if (code.hasRoot) return null;
  return exported ? "Code files are not part of this snapshot." : (code.off ?? codeOff ?? NO_CODE);
}

/** The code paths to name as not found. None without a code folder: then nothing was looked for. */
export const notFoundPaths = (code: { hasRoot: boolean; missing: string[] }, exported: boolean): string[] => (code.hasRoot && !exported ? code.missing : []);
