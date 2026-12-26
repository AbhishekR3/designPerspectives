/** Saved credentials and a backup of them that dp 0.11.0 wrote, from before a git token had a host (Wave 17c, SEC-06): they open as they are, reading them writes nothing, and no remote gets such a token until it is typed again. */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { readBackup, restoreBackup } from "../../src/core/credentialBackup.js";
import { CREDENTIALS_FILE, CredentialStore, fixedKey, type CredentialsDoc } from "../../src/core/credentials.js";
import { ownGitWorld, shopRepo } from "./commitFixture.js";
import { client, ok, tmpDir } from "./helpers.js";

ownGitWorld();

const keys = fixedKey("a key for a test");
const PASSPHRASE = "a passphrase for a test";
/** What was typed then; none of them was ever a real one. */
const VALUES = { gh: "ghp_made-up-for-a-test-0001", gl: "glpat-made-up-for-a-test-0002", ot: "made-up-for-a-test-0003", llm: "sk-ant-made-up-for-a-test-0004" };

/** `.dp/credentials.json` as dp 0.11.0 wrote it (github, gitlab, other, anthropic; the first was used once), an entry a line. */
const ENTRIES = [
  '{"name":"gh","provider":"github","scopes":["repo"],"note":"deploys","created":"2026-12-26T08:49:45.059Z","updated":"2026-12-26T08:49:45.059Z","lastUsed":"2026-12-26T08:49:45.186Z","value":{"alg":"aes-256-gcm","salt":"s5cBgER23Tis1iRrXERftQ==","iv":"EtJN8MKu+/mIMhth","tag":"qU49i7TzIV3Eurl0C+110w==","data":"j9c4Cc3hc0aaDBHHQ6J1V9kZ7Gc3soQfcCTg"}}',
  '{"name":"gl","provider":"gitlab","scopes":[],"note":"","created":"2026-12-26T08:49:45.089Z","updated":"2026-12-26T08:49:45.089Z","lastUsed":null,"value":{"alg":"aes-256-gcm","salt":"S38lzAWslYpn6mnIXxZAqQ==","iv":"nRqWUOlMDgELRpep","tag":"R9GxY5IaFwCGyOGnFZnwKw==","data":"wJIziQ/uHD2qSz8cwk03zwXpnBrEKGuszMKTE+U="}}',
  '{"name":"ot","provider":"other","scopes":[],"note":"","created":"2026-12-26T08:49:45.115Z","updated":"2026-12-26T08:49:45.115Z","lastUsed":null,"value":{"alg":"aes-256-gcm","salt":"NOKQc/5edLvEymp5whMPbA==","iv":"mG0AZ9tzAqM+aLHv","tag":"4GE3UZ+4i1I98SOQaLowAw==","data":"Ygp+OsZ8Oew9T/0psor14uQ9HiMUvro="}}',
  '{"name":"llm","provider":"anthropic","scopes":[],"note":"","created":"2026-12-26T08:49:45.141Z","updated":"2026-12-26T08:49:45.141Z","lastUsed":null,"value":{"alg":"aes-256-gcm","salt":"KPwY09/fmtItuNI59Gx3Mw==","iv":"I3iDwX1se9YUQbzc","tag":"M81EKixV5UIurNGpWqH/TQ==","data":"cP5tqBukaatVuIhFBsMdFw09s9NePKE2MbCbmtF5"}}',
];
const FILE = `${JSON.stringify({ version: 1, credentials: ENTRIES.map((e) => JSON.parse(e)) }, null, 2)}\n`;
/** The backup that dp 0.11.0 made of the same entries. */
const BACKUP = {
  format: "dp-credentials-backup",
  version: 1,
  created: "2026-12-26T08:50:39.301Z",
  sealed: {
    alg: "aes-256-gcm",
    salt: "ayLwtXfWqB+kpGat218LZg==",
    iv: "hxmlBwOrgLYRv8iK",
    tag: "RN09uk9qeK8GhpxdbTo9sw==",
    data: "2wM1U4xDrAnpx5BtGV6nu4Kom9atTf4znU9K4WsWGl79KIB6i4wRHcMtq1LDhYCu3ZbVIAoD6C0ujnF2OsFb2sWShdm2g77R/JWtL9J9MKhcqRNhUfYT45gaPQs0CXCc30QhG0++6SFnRnuGdEHZOVQK0LYZXyqLP+xLFTi7zRFyUx8cqDlH9unC5d6QPRyciQQoi5Pzi98xL86ZK75h3AxPobA9oQHD2NQa+15gAXfF6FuALCeE6wzrR8xbbj86I9YCPi8lh2uCNUYlUiTZlj/MKnn0i+F/RuJsizLr5FdAIKbKIm18Xw1bmRWoCtx8wUAE7GzGokDhA1sfgPk8wlnWGuSsWmx4cYb9N5ewJAKWHrBYJltm2dFaBoouf5ymkylxMeazm2+gSkPBhA7UVjxUNMuzAyjw+87sgT7dodGQFPFQb0dihx9EdELHkRQUgj4a1ozcb9Au6NzJOv3JU8t14mSDhDAjCXEUx1OHYfmoDR83AT3TFK7IqDowS1MhIgu17a+5ZLKyB2GAn4CJ8YscFBxTyNWLagrej7aLkwuXXwtXW0Tm8NI85ezMtYxfZh0byiaLU9DgkI4s8brIj5wbYpqdKklIdwtZDHTygKW5dh+c4pG94ptQsjB4q44BjV4CjE7FVH3DonIyZpnIVqcUj1MBmeU/mKpWdVP1EZ+pKccz+rD5NWVjC85kJMCDoAUMPWsoZkwdQHt7vpyT38SFxTKDgTDV+k4oQl3F3scdGNFGvlO9YqqIEtjHECdJoDlac9Sm0ItAfc/kgqZLo+RIO3omvV9cbDt2nfkHkDG5Xg7O54V5TDKi457m2Kiqxu+4oH7ps6NM/IxfJlWRXnd4lJnZ/gxWsigPJEelMOQQFjMeiE9HCCvybNYkb7rgKFTUJe0EIhP6S2KLzpP87+jW3xD+sDXsrx1lFnOPX0bFwgfeXm+6MjLaoUAGEByvela8V73gT8pQ5KXA+IDnCib9H0MVY1dJ3jicQpMLuK3CLggiQNBwswtkh2fIyZxz0BNB3sABDTZuU/7jh/yNWh7rpKsBO/8j5fSPDJeRN3t+wouLmyNilzaYZ5RpkJeSSJxaTOLjiBr2pKljgRHQGX7IIIT/O/XzYB93sA1dvFqgVfKPfpeYb7DBtCKKE2gVVoYQTIx5GzcPmuSduuT/tBTHrP1yt5YZQwldTPsjVj4tSa05B8zifp017zNJLrP9fAS0WVwvfBgmObH69475gloxb9n35dLUm5O3vYBWy0iEb++kuLlc72fUYq/MmN7CsfGGFzOeYgnlhKWG8pXl88wV/JfiCgZxyXYc/VPZDNjlu49uStT5afDypfm0mSmwQ+xnEyodxPJyVPhZxtJWw0WYg5LuZaMAJQ3S2/jiBAwrXj4OK9OhlVjyH4HiHAj7NgmE/KeKbMfW3Z3q69+pO0EZWwB7MRQPpOQDCLWc1uPYEXT6GK79/VKFEu9urVam9TjSMs0xGmskIhxkvZzxegvWtOzpGDLctbcT1W6CDcV6z1HM/GyzyH762+/BQ39llWlEIEK3UbaaygzBIDGeVKn3XrTV44vrk+6Fx8oHyh90WG8RqkEnlI/0YdR9PTIcw4crUM064hQ+YUH59+jenX0e3lghjeTEXOCJoEAszRm1NaWuwdWK7UmLT+Y4UaRzURWfkZrPpPxQSG4EPtBINYwL8cJNuFGwuu0aMqMUbzt/VS7Nn56lpkBbDmL4WCQFEf2tcDNGmaePff8QcUnaP8soW9CNG8909hYrMcAAESvZecilm/RIBnNxiLmfL2CLfXegIX7CzL80A18SMJZyZG0O2qq9D3ACsrSyiATnNu4qWZALE1j4iH2QKrA7CY/klW/3Gp/5xGmGspC5efLy",
    kdf: { N: 65536, r: 8, p: 1 },
  },
};

const put = (dir: string): string => {
  const file = path.join(dir, CREDENTIALS_FILE);
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  fs.writeFileSync(file, FILE, { mode: 0o600 });
  return file;
};
const docOf = (file: string): CredentialsDoc => JSON.parse(fs.readFileSync(file, "utf-8"));

describe("a credentials file of dp 0.11.0", () => {
  it("opens every value, and stays the same bytes while it is only read, by the server's pages too", async () => {
    const dir = shopRepo();
    const file = put(dir);
    const store = new CredentialStore(dir, { keys });
    for (const [name, value] of Object.entries(VALUES)) expect(store.peek(name), name).toBe(value);
    const c = client(dir, { keys });
    const { credentials } = await ok(c.get("/api/credentials"));
    expect(credentials.map((x: { name: string; locked: boolean }) => [x.name, x.locked, "host" in x])).toEqual(Object.keys(VALUES).map((name) => [name, false, false]));
    expect((await ok(c.get("/api/push"))).tokens, "none is offered for a remote").toEqual([]);
    expect(fs.readFileSync(file, "utf-8")).toBe(FILE);
  });

  it("no address is accepted with such a token, whatever its provider's usual host, until it is typed again", async () => {
    const dir = shopRepo();
    const file = put(dir);
    const c = client(dir, { keys });
    const accept = () => c.post("/api/push/accept", { address: "https://github.com/team/shop.git", credential: "gh" });
    const no = await accept();
    expect([no.status, no.json().detail]).toEqual([422, 'There is no saved token "gh" that is for a git host.']);
    expect((await ok(c.get("/api/push"))).hasRemote).toBe(false);
    expect(fs.readFileSync(file, "utf-8")).toBe(FILE);
    vi.spyOn(console, "error").mockImplementation(() => {});
    new CredentialStore(dir, { keys }).rotate("gh", VALUES.gh);
    expect(await ok(accept())).toMatchObject({ remote: { accepted: true, credential: "gh" }, tokens: [{ name: "gh", host: "github.com", locked: false }] });
    // The others are as they were.
    expect(docOf(file).credentials.slice(1)).toEqual(JSON.parse(FILE).credentials.slice(1));
  });

  it("a use of one adds the time of it and nothing else", () => {
    const dir = tmpDir();
    const file = put(dir);
    const now = new Date("2027-01-02T03:04:05.000Z");
    expect(new CredentialStore(dir, { keys, now: () => now }).get("gl")).toBe(VALUES.gl);
    expect(fs.readFileSync(file, "utf-8")).toBe(FILE.replace('"lastUsed": null', `"lastUsed": "${now.toISOString()}"`));
  });
});

describe("a backup of dp 0.11.0", () => {
  it.each(["a key for a test", "another key"])("is restored on a computer whose key is %s: the values open, and none has a host", (secret) => {
    const [dir, bundle] = [tmpDir(), path.join(tmpDir(), "old.dpbackup")];
    fs.writeFileSync(bundle, JSON.stringify(BACKUP));
    const store = new CredentialStore(dir, { keys: fixedKey(secret) });
    const { plan } = restoreBackup(store, readBackup(bundle, PASSPHRASE), { currentBmoText: null, checkBmo: () => undefined, writeBmo: () => undefined });
    expect(plan).toMatchObject({ replace: [], skipped: [] });
    expect([...plan.add].sort()).toEqual(Object.keys(VALUES).sort());
    for (const [name, value] of Object.entries(VALUES)) {
      expect(store.peek(name), name).toBe(value);
      expect(store.forGit(name), name).toBeNull();
    }
    expect(docOf(path.join(dir, CREDENTIALS_FILE)).credentials.some((c) => "host" in c)).toBe(false);
  });
});
