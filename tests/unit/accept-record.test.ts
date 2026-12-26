/** The one reader and writer of "accepted on this computer" records (Wave 17a): files written by 0.11.0 read and rewritten as before, and a record that cannot be used accepts nothing. */

import fs from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { acceptCommand, acceptedCommandsFile, commandHash, isCommandAccepted } from "../../src/assistant/commandAccept.js";
import { recordedHash, saveHere, type HereList } from "../../src/core/acceptedHere.js";
import { readAccepted, recordFile, writeAccepted, type AcceptRecord } from "../../src/core/acceptRecord.js";
import { keyDir } from "../../src/core/credentials.js";
import { tmpDir } from "./helpers.js";

beforeEach(() => {
  vi.stubEnv("XDG_CONFIG_HOME", tmpDir());
  return () => vi.unstubAllEnvs();
});

const HASH = "a".repeat(64);
const AT = "2026-12-01T10:00:00.000Z";
const DOTS: HereList = { file: "dot-paths.json", record: "dot-paths-accepted.json", what: "the added dot paths", showPath: false };
const TYPES: HereList = { file: "open-types.json", record: "open-types-accepted.json", what: "the added open types", showPath: true };
const COMMAND = { command: { argv: ["my-agent"] }, timeoutSeconds: 60 };

/** A record as 0.11.0 wrote it: 2 spaces, `version` then `accepted`, `hash` before `at`, folders sorted, mode 0600. */
function old(file: string, accepted: Record<string, string>): string {
  const rows = Object.fromEntries(
    Object.keys(accepted)
      .sort()
      .map((folder) => [folder, { hash: accepted[folder]!, at: AT }]),
  );
  const text = `${JSON.stringify({ version: 1, accepted: rows }, null, 2)}\n`;
  fs.mkdirSync(keyDir(), { recursive: true, mode: 0o700 });
  const at = path.join(keyDir(), file);
  fs.writeFileSync(at, text, { mode: 0o600 });
  return text;
}
const projectDir = (): string => fs.realpathSync(tmpDir());
const read = (file: string): string => fs.readFileSync(path.join(keyDir(), file), "utf-8");

/** For each of the three older users: how it asks, how it saves, and the words of its damaged record. */
const USERS = [
  {
    file: DOTS.record,
    asks: (p: string) => recordedHash(p, DOTS) === HASH,
    saves: (p: string) => saveHere(p, DOTS, "{}\n", HASH, undefined, () => new Date(AT)),
    hash: HASH,
    again: "save the added dot paths again",
    showPath: false,
  },
  {
    file: TYPES.record,
    asks: (p: string) => recordedHash(p, TYPES) === HASH,
    saves: (p: string) => saveHere(p, TYPES, "{}\n", HASH, undefined, () => new Date(AT)),
    hash: HASH,
    again: "save the added open types again",
    showPath: true,
  },
  {
    file: "bmo-commands-accepted.json",
    asks: (p: string) => isCommandAccepted(p, COMMAND),
    saves: (p: string) => void acceptCommand(p, COMMAND, undefined, () => new Date(AT)),
    hash: commandHash({ argv: ["my-agent"], timeoutSeconds: 60 }),
    again: "accept the commands again",
    showPath: true,
  },
];

describe.each(USERS)("$file as 0.11.0 wrote it", (u) => {
  it("is read, and saving another folder keeps the old entry byte for byte", () => {
    const [mine, next] = [projectDir(), projectDir()];
    old(u.file, { [mine]: u.hash });
    expect(u.asks(mine)).toBe(true);
    u.saves(next);
    const after = read(u.file);
    expect(after).toBe(old(u.file, { [mine]: u.hash, [next]: u.hash }));
    expect(fs.statSync(path.join(keyDir(), u.file)).mode & 0o777).toBe(0o600);
  });

  it.each([
    ["a link", (at: string) => (fs.renameSync(at, `${at}.real`), fs.symlinkSync(`${at}.real`, at)), /is a symbolic link; dp only uses a plain file it made\./],
    ["readable by others", (at: string) => fs.chmodSync(at, 0o644), /can be read or written by other accounts; dp will not use it\. Run `chmod 600/],
    ["not JSON", (at: string) => fs.writeFileSync(at, "{ half"), /is damaged \(not JSON\)\./],
    ["a field that is new", (at: string) => fs.writeFileSync(at, fs.readFileSync(at, "utf-8").replace('"at"', '"elsewhere": true,\n      "at"')), /is damaged; remove it and /],
    ["a folder", (at: string) => (fs.rmSync(at), fs.mkdirSync(at)), /is not a plain file\.|can be read or written/],
  ])("%s: accepts nothing, is not written over, and the message is as before", (_what, spoil, words) => {
    const dir = projectDir();
    old(u.file, { [dir]: u.hash });
    const at = path.join(keyDir(), u.file);
    spoil(at);
    const was = fs.statSync(at).isFile() ? fs.readFileSync(at) : null;
    let said = "";
    try {
      u.saves(dir);
    } catch (e) {
      said = (e as Error).message;
    }
    expect(said).toMatch(words);
    expect(said.startsWith(u.showPath ? at : `${u.file} (next to dp's key file)`), said).toBe(true);
    if (said.includes("remove it")) expect(said).toContain(u.again);
    if (u.file === "bmo-commands-accepted.json") expect(u.asks(dir)).toBe(false);
    else expect(() => u.asks(dir)).toThrow();
    if (was) expect(fs.readFileSync(at).equals(was)).toBe(true);
  });
});

describe("a record whose entries may say elsewhere", () => {
  const record: AcceptRecord = { file: "git-programs-accepted.json", again: "accept the programs again", showPath: false, elsewhere: true };
  const file = () => recordFile(record);

  it("keeps it, and takes no other value of it", () => {
    writeAccepted(record, file(), { "/b": { hash: HASH, at: AT }, "/a": { hash: HASH, at: AT, elsewhere: true } });
    expect(Object.keys(readAccepted(record, file()))).toEqual(["/a", "/b"]);
    expect(readAccepted(record, file())["/a"]).toEqual({ hash: HASH, at: AT, elsewhere: true });
    expect(fs.statSync(keyDir()).mode & 0o777).toBe(0o700);
    for (const bad of ['"yes"', "false"]) {
      fs.writeFileSync(file(), fs.readFileSync(file(), "utf-8").replace('"elsewhere": true', `"elsewhere": ${bad}`));
      expect(() => readAccepted(record, file()), bad).toThrow(/is damaged; remove it and accept the programs again/);
      writeFresh();
    }
    function writeFresh(): void {
      fs.rmSync(file());
      writeAccepted(record, file(), { "/a": { hash: HASH, at: AT, elsewhere: true } });
    }
  });

  it.each([
    ["another version", { version: 2, accepted: {} }],
    ["an unknown top field", { version: 1, accepted: {}, also: 1 }],
    ["a folder that is not absolute", { version: 1, accepted: { rel: { hash: HASH, at: AT } } }],
    ["a hash that is none", { version: 1, accepted: { "/a": { hash: "x", at: AT } } }],
    ["no time", { version: 1, accepted: { "/a": { hash: HASH } } }],
  ])("%s is damaged", (_what, doc) => {
    fs.mkdirSync(keyDir(), { recursive: true });
    fs.writeFileSync(file(), JSON.stringify(doc), { mode: 0o600 });
    expect(() => readAccepted(record, file())).toThrow(/is damaged/);
    expect(() => writeAccepted(record, file(), {})).toThrow(/is damaged/);
  });

  it("no file is an empty record, and acceptedCommandsFile stays in the key folder", () => {
    expect(readAccepted(record, file())).toEqual({});
    expect(path.dirname(acceptedCommandsFile())).toBe(path.resolve(keyDir()));
  });
});
