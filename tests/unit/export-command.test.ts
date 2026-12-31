/** The command that the export dialog shows for a folder (Wave 38b, PRO-18; `shellQuote` and `folderCommand` in ui/src/common/exportText.ts): what bash and zsh make of each quoted word is the word, in a script and at a prompt, and fish can read it too, and dp's own command line reads the same choices from it that the app asks for. */

import { spawnSync } from "node:child_process";
import type { Command } from "commander";
import { describe, expect, it } from "vitest";
import { program } from "../../src/cli.js";
import { EXPORT_WITHOUT } from "../../src/shared/types.js";
import { askOf, CAN_ADD, firstChoices, FOLDER, folderCommand, ROLE, shellQuote, type ExportChoices } from "../../ui/src/common/exportText.js";
import { dice } from "./modelTablesFixture.js";

/** The shells of a terminal on macOS and Linux, without the settings of whoever runs the tests. */
const SHELLS = [
  { name: "bash", args: ["--norc", "--noprofile"] },
  { name: "zsh", args: ["-f"] },
].filter(({ name }) => spawnSync(name, ["-c", "exit 0"]).status === 0);

/** What `script` prints, as the texts between NUL characters. */
function printed(shell: (typeof SHELLS)[number], script: string): string[] {
  const r = spawnSync(shell.name, [...shell.args, "-c", script], { encoding: "utf-8", maxBuffer: 64 * 1024 * 1024 });
  expect(r.stderr).toBe("");
  return r.stdout.split("\0").slice(0, -1);
}

const WORDS = [
  ...["", " ", "two words", " around ", "it's", "'", "''", "'a'b'", '"', 'say "hi"', "$HOME", "${HOME}", "$(id)", "`id`", "$'x'", "!", "!!", "a!b", "it's!x"],
  ...["*", "?", "[a]", "{a,b}", "~", "~/x", "a~", "=ls", "#x", "a#b", "a;b", "a&b", "a|b", "a>b", "(a)", "-n", "--yes", "%s", "%%", "^a^b"],
  ...["\\", "a\\", "a\\'", "\\n", "\\\\", "'\\", "\\'"],
  ...["a\nb", "\n", "a\n", "\t", "a\tb", "a\r", "\r\n", "\u0007", "\u001b[31mred\u001b[0m", "\u001b]0;title\u0007", "\u007f", "\u0085", "\u009b31m"],
  ...["\u202eabc", "a\u2066b\u2069", "\u200b", "\ufeff", "a\u2028b", "a\u2029b", "\u00a0", "\u00ad", "\u001b'\\\n!$`"],
  ...["Größe", "日本", "🙂", "a 🙂 b", "👩‍👩‍👧", "🙂'\u202e", "e\u0301", "\u{e0001}x"],
  ...["1\u00012", "\u001b7", "\u00010", "\u202e7"], // a number after a character that is written as a number
];

describe("one word of a command", () => {
  it.each(SHELLS)("$name gives the word back, whatever is in it", (shell) => {
    const got = printed(shell, WORDS.map((w) => `printf '%s\\0' ${shellQuote(w)}`).join("\n"));
    expect(got).toEqual(WORDS);
  });

  it.each(SHELLS)("$name gives 2,000 texts back that were made at random", (shell) => {
    const roll = dice(38);
    const PIECES = [..."ab19 '\"\\$`!*?~#=%{}[]()<>|&;^-_/.,:\t\n\r\u0001\u001b\u007f\u0085\u200d\u202e\u2028\ufeffé日🙂"];
    const words = Array.from({ length: 2000 }, () => Array.from({ length: roll(9) }, () => PIECES[roll(PIECES.length)]!).join(""));
    const got = printed(shell, words.map((w) => `printf '%s\\0' ${shellQuote(w)}`).join("\n"));
    expect(got).toHaveLength(words.length);
    words.forEach((w, i) => expect(got[i], shellQuote(w)).toBe(w));
  });

  it("holds nothing that ends a line or acts on the terminal it is pasted into, and leaves plain words as they are", () => {
    for (const w of WORDS) expect(shellQuote(w), JSON.stringify(w)).not.toMatch(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u);
    for (const w of ["main", "/Users/ana/shop", "ref:v1.0", "element:web.dp.notes", "a_b-c+d@e,f"]) expect(shellQuote(w)).toBe(w);
  });

  /** fish is not on every computer. It takes a backslash before a quote or a backslash as one character also between single quotes, where bash and zsh take it as it is. */
  it("has a backslash only outside of single quotes, so that fish reads the same, but for a character that is written as a number", () => {
    const quoted = WORDS.filter((w) => shellQuote(w) !== w && !shellQuote(w).startsWith("$"));
    expect(quoted.filter((w) => w.includes("\\")).length).toBeGreaterThan(5);
    for (const w of quoted) {
      expect(shellQuote(w)).toMatch(/^(?:'[^'\\]*'|\\['\\])+$/);
      expect(shellQuote(w).replace(/'([^'\\]*)'|\\(['\\])/g, (_all, inside?: string, one?: string) => one ?? inside!)).toBe(w);
    }
  });

  /** At a prompt `!` stands for an earlier command, which a script does not show. bash does that with its input once both options are set. */
  it.runIf(SHELLS.some((s) => s.name === "bash"))("at a prompt of bash no `!` in it brings an earlier command back", () => {
    const words = [...WORDS.filter((w) => w.includes("!")), "!!\u001b", "it's\u202e !!", "it's\u001b!printf"];
    const input = ["set -o history", "set -H", ...words.map((w) => `printf '%s\\0' ${shellQuote(w)}`), ""].join("\n");
    const r = spawnSync("bash", ["--norc", "--noprofile"], { input, encoding: "utf-8" });
    expect(r.stdout.split("\0").slice(0, -1)).toEqual(words);
  });
});

/** What dp reads from a command line: the folder and the options of `dp export html`. Nothing is exported. */
async function parsed(argv: string[]): Promise<{ dir: string; o: Record<string, unknown> }> {
  const p = program();
  const named = (of: Command, name: string): Command => of.commands.find((c) => c.name() === name)!;
  let got: { dir: string; o: Record<string, unknown> } | null = null;
  named(named(p, "export"), "html").action((dir: string, o: Record<string, unknown>) => void (got = { dir, o }));
  p.exitOverride();
  await p.parseAsync(argv, { from: "user" });
  return got!;
}

/** The words of `command` after "dp", as `shell` hands them to a program. */
const wordsOf = (shell: (typeof SHELLS)[number], command: string): string[] => printed(shell, `dp() { printf '%s\\0' "$@"; }\n${command}`);

const plain = firstChoices("main");
const FIELD = ["element:web.dp.notes", "view:flow-buy.step2.description#2", "data:/state.elements[it's].name", "attachment:0123456789ab"];

describe("the command for a folder", () => {
  it.each(SHELLS)("$name and dP read from it what the app asks for, for choices made at random", async (shell) => {
    const roll = dice(6);
    const some = <T>(all: readonly T[]): T[] => all.filter(() => roll(2) === 1);
    for (let n = 0; n < 40; n++) {
      const c: ExportChoices = {
        version: ["main", "ref:HEAD", "ref:v1.0", "ref:it's (old)"][roll(4)]!,
        typed: roll(3) ? null : [" feature/new cart ", "main", "HEAD~2", "a$b"][roll(4)]!,
        role: ["", "partner", "Größter $Kunde"][roll(3)]!,
        with: some(CAN_ADD),
        without: some(EXPORT_WITHOUT),
        date: roll(2) ? "2026-12-01" : "",
      };
      const roleAsked = c.role !== "" && roll(2) === 1;
      const allowed = some(FIELD);
      const root = ["/Users/ana/shop", "/Users/ana/My shop's $HOME", "/tmp/a\nb"][roll(3)]!;
      const command = folderCommand(root, c, roleAsked, allowed);
      expect(command.startsWith("dp ")).toBe(true);
      const { dir, o } = await parsed(wordsOf(shell, command));
      expect([dir, o.out], command).toEqual([root, FOLDER]);
      const ask = askOf(c, roleAsked);
      expect({ version: o.model, role: o.as, with: o.with ?? [], without: o.without ?? [], date: o.date, allowed: o.allowSecretLooking ?? [] }, command).toEqual({
        version: ask.version,
        role: ask.role,
        with: ask.with ?? [],
        without: ask.without ?? [],
        date: ask.date,
        allowed,
      });
      // It shows the report first, and writes nothing before it is told to.
      expect([o.yes, o.singleFile, o.codeRoot]).toEqual([undefined, undefined, undefined]);
    }
  });

  it("is as short as it can be, and has a place to fill in for a role that is still to be chosen", () => {
    expect(folderCommand("/Users/ana/shop", plain, false)).toBe("dp export html /Users/ana/shop --out FOLDER");
    expect(folderCommand("/Users/ana/shop", plain, true)).toBe(`dp export html /Users/ana/shop --out FOLDER --as ${ROLE}`);
    expect(folderCommand("/Users/ana/shop", { ...plain, role: "partner" }, false)).toBe("dp export html /Users/ana/shop --out FOLDER");
    expect(folderCommand("/Users/ana/shop", { ...plain, version: "ref:v1.0", role: "partner", with: ["metrics"], without: ["notes", "costs"], date: "2026-12-01" }, true, FIELD.slice(0, 2))).toBe(
      "dp export html /Users/ana/shop --out FOLDER --model ref:v1.0 --as partner --with metrics --without notes,costs --date 2026-12-01 --allow-secret-looking element:web.dp.notes --allow-secret-looking 'view:flow-buy.step2.description#2'",
    );
  });
});
