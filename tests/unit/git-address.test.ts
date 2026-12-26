/** The addresses dp pushes to (DRF-07): which forms are taken, the host a saved token is compared with, and that a refusal never repeats an address. */
import { describe, expect, it } from "vitest";
import { ADDRESS_MAX, readGitAddress, readGitHost } from "../../src/shared/gitAddress.js";

describe("readGitAddress", () => {
  it.each([
    ["https://github.com/a/b.git", "https", "github.com"],
    ["  https://GitHub.com/a/b  ", "https", "github.com"],
    ["https://github.com:443/a", "https", "github.com"],
    ["https://git.example.org:8443/team/model", "https", "git.example.org:8443"],
    ["ssh://git@git.example.org/a", "ssh", "git.example.org"],
    ["ssh://git@git.example.org:22/a", "ssh", "git.example.org"],
    ["ssh://git@git.example.org:2222/~me/a", "ssh", "git.example.org:2222"],
    ["git@github.com:a/b.git", "ssh", "github.com"],
    ["github.com-work:a/b", "ssh", "github.com-work"],
    ["git@git.example.org:/srv/git/a", "ssh", "git.example.org"],
  ])("takes %s", (text, kind, host) => {
    expect(readGitAddress(text)).toEqual({ address: text.trim(), kind, host, loopback: false });
  });

  it.each(["https://127.0.0.1:9/a", "https://localhost/a", "https://[::1]/a", "git@localhost:a", "https://git.localhost/a", "https://a.b.LocalHost:9/a", "git@shop.localhost:a"])(
    "says that %s is this computer",
    (text) => {
      expect(readGitAddress(text)).toMatchObject({ loopback: true });
    },
  );

  it.each([
    // other ways git connects, and folders
    "http://git.example.org/a",
    "git://git.example.org/a",
    "file:///srv/git/a",
    "/srv/git/a",
    "../a",
    "C:/a",
    "c:a",
    "ext::sh -c id",
    "ext::id",
    "fd::7",
    // options
    "-oProxyCommand=id",
    "--upload-pack=id",
    "ssh://-oProxyCommand=id/a",
    "git@-oProxyCommand=id:a",
    "git@git.example.org:-a",
    // sign-ins in it
    "https://me@git.example.org/a",
    "https://me:pw@git.example.org/a",
    "ssh://git:pw@git.example.org/a",
    "me:pw@git.example.org/a",
    "me:pw@git.example.org:a",
    "https:me:pw@git.example.org/a",
    "https:/me:pw@git.example.org/a",
    "git@git.example.org:me:pw@b/a",
    // an address that lost a part
    "https:/git.example.org/a",
    "HTTPS:git.example.org/a",
    // hidden or odd characters
    "https://git.example.org/a b",
    "https://git.example.org/a\nb",
    "https://git.example.org/ä",
    "https://git.example.org/a\\b",
    "https://git.example.org/a?b",
    "https://git.example.org/a#b",
    "https://git.example.org/%00",
    "https://git.example.org/%0a",
    "https://git.example.org/a%3fb",
    "https://git.example.org/%zz",
    "https://git.example.org/a/../b",
    "https://git.example.org/a/%2e%2e/b",
    "git@git.example.org:../b",
    // hosts
    "https://git.example.org",
    "https://git.example.org/",
    "https://git.example.org./a",
    "https://git..example.org/a",
    "https://git.example.org:0/a",
    "https://git.example.org:99999/a",
    "https://2130706433/a",
    "https://0x7f.1/a",
    "https://127.1/a",
    "https://0.0.0.0/a",
    "https://[::]/a",
    "https://[::ffff:0:0]/a",
    "https://[::ffff:0.0.0.0]/a",
    "https://169.254.169.254/latest",
    "https://metadata.google.internal/a",
    "https://[fe80::1]/a",
    "https://[::ffff:169.254.169.254]/a",
    "git@169.254.169.254:a",
    "",
    "   ",
  ])("does not take %j", (text) => {
    expect(readGitAddress(text)).toEqual({ problem: expect.stringMatching(/\.$/) });
  });

  it("never repeats an address that it does not take, which can hold a sign-in", () => {
    const secret = "s3cr3t-token";
    for (const text of [
      `https://me:${secret}@git.example.org/a`,
      `https://${secret}@git.example.org/a`,
      `ssh://git:${secret}@h/a`,
      `http://${secret}@h/a`,
      `https://h/${secret}?x`,
      `ftp://me:${secret}@h/`,
    ]) {
      const read = readGitAddress(text);
      expect("problem" in read && !read.problem.includes(secret), text).toBe(true);
    }
  });

  it("has a limit, and is quick on long texts", () => {
    const start = `https://git.example.org/`;
    expect(readGitAddress(start + "a".repeat(ADDRESS_MAX - start.length))).toMatchObject({ kind: "https" });
    expect(readGitAddress(start + "a".repeat(ADDRESS_MAX))).toHaveProperty("problem");
    const t = performance.now();
    for (const text of ["a".repeat(ADDRESS_MAX), "a.".repeat(ADDRESS_MAX / 2), "a-".repeat(ADDRESS_MAX / 2), `https://${"a-".repeat(200)}`]) readGitAddress(text);
    expect(performance.now() - t).toBeLessThan(200);
  });
});

describe("readGitHost", () => {
  it("writes a host as it is compared", () => {
    expect(readGitHost(" GitHub.com ")).toEqual({ host: "github.com" });
    expect(readGitHost("git.example.org:443")).toEqual({ host: "git.example.org" });
    expect(readGitHost("git.example.org:8443")).toEqual({ host: "git.example.org:8443" });
    expect(readGitHost("127.0.0.1:5000")).toEqual({ host: "127.0.0.1:5000" });
  });

  it.each(["", "https://git.example.org", "git.example.org/a", "me@git.example.org", "a b", "169.254.169.254", "2130706433", "git.example.org:0", "-a", "a".repeat(300)])(
    "does not take %j",
    (text) => {
      expect(readGitHost(text)).toHaveProperty("problem");
    },
  );
});
