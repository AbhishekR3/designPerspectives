/** A line of Markdown, or a sentence that names a command: what stands between backticks is code. A backtick without its pair stays as it is. */
export function codeSpans(line: string) {
  const parts = line.split("`");
  return parts.length % 2 ? parts.map((t, n) => (n % 2 ? <code key={n}>{t}</code> : t)) : line;
}
