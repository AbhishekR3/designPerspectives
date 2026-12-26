/** Host names that are never, or not always, a target: this computer itself, and the addresses where a cloud keeps its credentials. Pure. */

/** True for a dotted IPv4 address in 127.0.0.0/8. */
function ipv4Loopback(h: string): boolean {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h);
  return !!m && Number(m[1]) === 127 && m.slice(2).every((x) => Number(x) <= 255);
}

/**
 * True for a loopback host: 127.0.0.0/8, ::1 or localhost, also as an IPv4-mapped IPv6 address (::ffff:127.0.0.1). Takes a
 * URL's `hostname` (IPv6 in brackets; the URL parser writes ::ffff:127.0.0.1 as [::ffff:7f00:1]) or a socket's remote
 * address (IPv6 without brackets). Any IPv6 spelling is read as the URL parser normalises it.
 */
export function isLoopback(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/\.$/, "");
  if (h === "localhost") return true;
  const bare = h.replace(/^\[(.*)\]$/, "$1");
  if (ipv4Loopback(bare)) return true;
  if (!bare.includes(":")) return false;
  let v6: string;
  try {
    v6 = new URL(`http://[${bare}]/`).hostname.slice(1, -1);
  } catch {
    return false;
  }
  if (v6 === "::1") return true;
  // An IPv4 address inside an IPv6 one: ::ffff:7fxx:xxxx is 127.x.x.x.
  const mapped = /^::ffff:([0-9a-f]{1,4}):[0-9a-f]{1,4}$/.exec(v6);
  return !!mapped && parseInt(mapped[1]!, 16) >> 8 === 127;
}

/**
 * The same, and the names below localhost ("git.localhost"), which most computers take for themselves and some ask the network about. For
 * a rule that keeps this computer out. One that lets it in asks `isLoopback`, which holds only for names that never lead anywhere else.
 */
export const maybeLoopback = (hostname: string): boolean => isLoopback(hostname) || /\.localhost\.?$/i.test(hostname);

/** Link-local and cloud-metadata addresses (169.254.0.0/16, fe80::/10, the metadata host names): never a model server, and where a cloud's credentials live. `hostname` as `URL` gives it (numeric spellings are already dotted decimal). */
export function isLinkLocal(hostname: string): boolean {
  const h = hostname
    .toLowerCase()
    .replace(/\.$/, "")
    .replace(/^\[|\]$/g, "");
  if (h === "metadata.google.internal" || h === "metadata") return true;
  if (/^169\.254\.\d{1,3}\.\d{1,3}$/.test(h)) return true;
  if (/^fe[89ab][0-9a-f]:/.test(h)) return true;
  // An IPv4 address inside an IPv6 one: ::ffff:a9fe:xxxx is 169.254.x.x.
  return /^(?:0{0,4}:){2,5}ffff:a9fe:[0-9a-f]{1,4}$/.test(h) || /^::ffff:169\.254\.\d{1,3}\.\d{1,3}$/.test(h);
}
