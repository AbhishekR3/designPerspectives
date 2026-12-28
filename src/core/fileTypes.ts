/**
 * The file types dp knows (Wave 5b, COD-06): the one table from a file's extension to its language, built from the language
 * packs, plus the data and document types that have no pack.
 */

import path from "node:path";
import type { Language, LanguagePack } from "./codePatterns.js";
import { LANGUAGE_PACKS } from "./languagePacks/index.js";

/** Types with no code to read. */
const DATA_TYPES: readonly Language[] = [
  { id: "json", name: "JSON", extensions: [".json"] },
  { id: "yaml", name: "YAML", extensions: [".yaml", ".yml"] },
  { id: "markdown", name: "Markdown", extensions: [".md"] },
  { id: "toml", name: "TOML", extensions: [".toml"] },
  { id: "html", name: "HTML", extensions: [".html"] },
  { id: "css", name: "CSS", extensions: [".css", ".scss"] },
  { id: "sql", name: "SQL", extensions: [".sql"] },
  { id: "shell", name: "Shell", extensions: [".sh"] },
  { id: "text", name: "Text", extensions: [".txt"] },
];

/** Endings of data, settings and project files that no page names by a language of their own. */
const DATA_ENDINGS: ReadonlySet<string> = new Set([
  ...[".json5", ".jsonc", ".jsonl", ".ndjson", ".geojson", ".webmanifest", ".xml", ".xsd", ".csv", ".tsv", ".parquet", ".avro", ".xls", ".xlsx", ".ods", ".dat", ".log"],
  ...[".ini", ".cfg", ".conf", ".config", ".properties", ".env", ".plist", ".po", ".pot", ".resx"],
  ...[".csproj", ".fsproj", ".vbproj", ".props", ".targets", ".sln", ".slnx", ".nuspec", ".gradle", ".sbt", ".mod", ".work"],
]);

/** The data types a code diagram shows beside code. */
const SHOWN_DATA = new Set(["sql", "yaml", "json", "markdown"]);

interface FileType {
  language: Language;
  pack: LanguagePack | null;
}

const BY_EXTENSION = new Map<string, FileType>();
const NAMES = new Map<string, string>();
function register(language: Language, pack: LanguagePack | null): void {
  NAMES.set(language.id, language.name);
  for (const ext of language.extensions) BY_EXTENSION.set(ext, { language, pack });
}
for (const pack of LANGUAGE_PACKS) for (const language of pack.languages) register(language, pack);
for (const language of DATA_TYPES) register(language, null);

const typeOf = (file: string): FileType | undefined => BY_EXTENSION.get(path.posix.extname(file).toLowerCase());

/** The ID of a file's language, by its extension (letter case ignored); null when dp knows none. Data types have one too. */
export const languageOf = (file: string): string | null => typeOf(file)?.language.id ?? null;

/** A language's name as shown. An ID dp does not know is its own name. */
export const languageName = (id: string): string => NAMES.get(id) ?? id;

/** The pack that reads a file; null for data and for a file of no known language. */
export const packOf = (file: string): LanguagePack | null => typeOf(file)?.pack ?? null;

/** Whether a file is source code of a language with a pack. */
export const isCodeFile = (file: string): boolean => packOf(file) !== null;

/** The ending of a file whose type dp does not know, in lower case (".vue"): neither code it reads nor data. Null for the others, and for a name without an ending. */
export function unknownEnding(file: string): string | null {
  const ending = path.posix.extname(file).toLowerCase();
  return ending.length < 2 || BY_EXTENSION.has(ending) || DATA_ENDINGS.has(ending) ? null : ending;
}

/** The extensions of the files a code diagram shows. */
export const SHOWN_EXT: ReadonlySet<string> = new Set([...BY_EXTENSION].filter(([, t]) => t.pack !== null || SHOWN_DATA.has(t.language.id)).map(([ext]) => ext));
