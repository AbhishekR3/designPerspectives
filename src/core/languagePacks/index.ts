/**
 * The language packs, in a fixed order (Wave 5b, COD-06). The format is in codePatterns.ts.
 *
 * To write a pack, make one file here with one constant, `export const NAME = { … } satisfies LanguagePack`, and add it to the
 * list below. It holds only data: a test fails on a function, a call or `new` in it. python.ts is a short example.
 *
 * 1. `languages`: with these alone, the files have a type and count as code, and nothing is read in them. Languages that read
 *    the same way share a pack.
 * 2. `mask`: every kind of comment and of string. Start here, and try it on real code: a kind that is missing can hide what
 *    follows it, or make code out of text.
 * 3. `separators`: the characters behind which a statement can start in the middle of a line. A pattern is tried where a line
 *    starts and behind each of these, with the blanks skipped, so it never begins with blanks, `^` or `\b`.
 * 4. `imports`: `start` runs to the place where the imported text begins; `reads` says what the text looks like. Lists,
 *    brackets, common starts and other names (`as`, `=>`) are read by the engine: a pattern describes one name.
 * 5. `definitions`: `modifier` is one word that may stand before a definition; up to eight are skipped. A pattern that needs
 *    what is behind a bracket stops before the bracket (`(?=\()`) and goes on in `afterBracket`, which begins with `\)`.
 *    It never tries to match what is between brackets.
 * 6. `resolve`: where the text leads, under the name that `imports` uses (`rule`). Forms that lead elsewhere have their own.
 * 7. `entryPoints`, `testFolders` and `testFiles` are hints for a person. Leave out what would be a guess.
 *
 * What a pattern sees is masked text: write ` *` for blanks, never `\s`; a comment is blanks; what a string holds is `·`, once
 * for each character, between its marks. `validatePack` says what is wrong with a pattern, and where. When two parts can match
 * the same text, put something between them that only one can match, or make them one class (`[\w.]+` for `(?:\w+\.)*\w+`).
 */

import type { LanguagePack } from "../codePatterns.js";
import { C } from "./c.js";
import { CSHARP } from "./csharp.js";
import { GO } from "./go.js";
import { JAVA } from "./java.js";
import { JAVASCRIPT } from "./javascript.js";
import { KOTLIN } from "./kotlin.js";
import { PHP } from "./php.js";
import { PYTHON } from "./python.js";
import { RUBY } from "./ruby.js";
import { RUST } from "./rust.js";
import { SCALA } from "./scala.js";
import { SWIFT } from "./swift.js";

export const LANGUAGE_PACKS: readonly LanguagePack[] = [PYTHON, JAVASCRIPT, JAVA, KOTLIN, SCALA, CSHARP, GO, RUST, C, RUBY, PHP, SWIFT];
