/** A short excerpt of a help section for a search result: the first line with a query word, else the first line, cut to 140 characters. Pure. */
import { tokenize } from "../core/wordIndex.js";

export function snippetOfSection(text: string, query: string, max = 140): string {
  const words = new Set(tokenize(query));
  const lines = text.split("\n").filter((l) => l.trim());
  const hit = lines.find((l) => tokenize(l).some((t) => words.has(t))) ?? lines[0] ?? "";
  const one = hit.replace(/\s+/g, " ").trim();
  return one.length > max ? `${one.slice(0, max - 1).trimEnd()}…` : one;
}
