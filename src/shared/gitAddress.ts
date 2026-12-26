/**
 * The addresses dp pushes to (DRF-07): `https://`, `ssh://` and `user@host:path`, and nothing else that git would take. Read by the server,
 * the CLI and the page alike. Pure.
 *
 * The forms are read by strict patterns, not by a URL parser: git, curl and ssh each read an address in their own way, and only an
 * address that all of them read alike is taken. So no sign-in in it, no query, no escape that hides a character, no odd host.
 */

import { isLinkLocal, maybeLoopback } from "./hostNames.js";

export interface GitAddress {
  /** As it was typed. */
  address: string;
  kind: "https" | "ssh";
  /** In lower case, with a port when it is not the usual one (443 for https, 22 for ssh): what a saved token's host is compared with. */
  host: string;
  /** This computer itself, or a name that can stand for it. */
  loopback: boolean;
}

export const ADDRESS_MAX = 500;
const FORMS = "Write it as https://host/path, ssh://user@host/path or user@host:path.";

// A label starts and ends with a letter or a digit; "_" and "-" may stand inside (names from an ssh configuration have them).
const NAME = "[A-Za-z0-9](?:[A-Za-z0-9_-]{0,61}[A-Za-z0-9])?(?:\\.[A-Za-z0-9](?:[A-Za-z0-9_-]{0,61}[A-Za-z0-9])?)*";
const HOST = `(${NAME}|\\[[0-9A-Fa-f:.]{2,45}\\])`;
const PORT = "(?::([0-9]{1,5}))?";
const USER = "(?:[A-Za-z0-9_][A-Za-z0-9._-]*@)?";
const HTTPS = new RegExp(`^https://${HOST}${PORT}/(.+)$`);
const SSH = new RegExp(`^ssh://${USER}${HOST}${PORT}/(.+)$`);
const SCP = new RegExp(`^${USER}(${NAME}):(.+)$`);
const HOST_ALONE = new RegExp(`^${HOST}${PORT}$`);

/** The host as every program would reach it: "2130706433" is 127.0.0.1. Null: it is no host. */
function reached(host: string): string | null {
  try {
    return new URL(`https://${host}/`).hostname;
  } catch {
    return null;
  }
}

/** The host with its port in the form they are compared in, or what is wrong with it, as a sentence. */
function readHost(host: string, port: string | undefined, usual: number): { host: string; loopback: boolean } | { problem: string } {
  const at = reached(host);
  if (at === null) return { problem: `"${host}" is not the name of a host.` };
  if (isLinkLocal(at)) return { problem: "This is a link-local or cloud-metadata address (169.254.x.x, fe80::, a metadata host name): that is never a git server." };
  // The last is 0.0.0.0 inside an IPv6 address. A connection to one of them ends at this computer.
  if (at === "0.0.0.0" || at === "[::]" || at === "[::ffff:0:0]") return { problem: `"${host}" stands for no host.` };
  const n = port === undefined ? usual : Number(port);
  if (n < 1 || n > 65535) return { problem: `"${port}" is not a port.` };
  // A number that is an address in another form would be another name for a host that is saved under its own.
  if (at !== host.toLowerCase()) return { problem: `Write the host "${host}" as ${at}.` };
  return { host: n === usual ? at : `${at}:${n}`, loopback: maybeLoopback(at) };
}

/** What is wrong with the path of an address, as a sentence, or null. */
function pathProblem(p: string): string | null {
  if (p.startsWith("-")) return 'The path may not start with "-".';
  let plain: string;
  try {
    plain = decodeURIComponent(p);
  } catch {
    return 'The path has a "%" that stands for nothing.';
  }
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f\\?#]/.test(plain)) return "The path hides a character that no repository's address has.";
  return plain.split("/").some((part) => part === "." || part === "..") ? 'The path may not have a part "." or "..".' : null;
}

/** Read an address as a person typed it. `problem`: why dp does not push there, as a sentence. It never repeats the address, which can hold a sign-in. */
export function readGitAddress(text: string): GitAddress | { problem: string } {
  const address = text.trim();
  if (!address) return { problem: "Write the address of the remote." };
  if (address.length > ADDRESS_MAX) return { problem: `The address can be at most ${ADDRESS_MAX} characters.` };
  // The last is one that lost its "https://": "user:TOKEN@host/path" would be read as the path "TOKEN@host/path" on a host "user".
  if (/^[a-z][a-z0-9+.-]*:\/\/[^/]*:[^/]*@/i.test(address) || /^https:\/\/[^/]*@/i.test(address) || (!address.includes("://") && /:.*@/.test(address))) {
    return { problem: "The address must not hold a user name or a token. Save the token as a credential, and choose it when the address is accepted." };
  }
  if (!/^[!-~]+$/.test(address) || /[\\?#]/.test(address)) return { problem: `The address holds a character that dp does not take. ${FORMS}` };
  if (address.startsWith("-") || /^[A-Za-z0-9]+::/.test(address)) return { problem: `dp pushes only over https and ssh. ${FORMS}` };
  const https = HTTPS.exec(address);
  const ssh = https ? null : SSH.exec(address);
  const scp = https || ssh || address.includes("://") ? null : SCP.exec(address);
  const m = https ?? ssh ?? scp;
  // One letter before the colon is a drive, and "https:/host/path" is no host called "https".
  if (!m || (scp && /^(?:[A-Za-z]|https?):/i.test(address))) return { problem: `dp pushes only over https and ssh. ${FORMS}` };
  const where = readHost(m[1]!, scp ? undefined : m[2], https ? 443 : 22);
  if ("problem" in where) return where;
  const wrong = pathProblem(scp ? m[2]! : m[3]!);
  return wrong ? { problem: wrong } : { address, kind: https ? "https" : "ssh", ...where };
}

/** The host a git token is for, as `GitAddress.host` writes it ("git.example.org", "git.example.org:8443"), or what is wrong with it. */
export function readGitHost(text: string): { host: string } | { problem: string } {
  const typed = text.trim();
  const m = typed.length > 260 ? null : HOST_ALONE.exec(typed);
  if (!m) return { problem: "Write the host alone, such as git.example.org, or git.example.org:8443 with a port: no https:// and no path." };
  const where = readHost(m[1]!, m[2], 443);
  return "problem" in where ? where : { host: where.host };
}
