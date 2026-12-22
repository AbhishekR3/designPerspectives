/** Request protection: security headers, Host check (DNS rebinding), cross-site and cross-origin
 *  checks, body size limit and JSON-only bodies, and the raw upload's own rule in their place for that one request
 *  (Wave 16a). Who may change what is decided in auth.ts. */

import type { Context, Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { secureHeaders } from "hono/secure-headers";
import { ATTACHMENT_MAX_BYTES } from "../shared/types.js";

/** The names a browser uses for a server bound to a loopback address. */
export const LOOPBACK_HOSTS = ["localhost", "127.0.0.1", "[::1]"];

/** Largest request body the API accepts. */
export const MAX_BODY_BYTES = 5 * 1024 * 1024;

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

declare module "hono" {
  interface ContextVariableMap {
    /** A Content-Security-Policy a route chose for its own answer (`ownCsp`): put back after `secureHeaders` has set the app's. */
    dpOwnCsp: string;
  }
}

/** The policy of a stored attachment (routes/attachments.ts): a sandbox (no script, no form, its own origin) that loads nothing. */
export const SANDBOX_CSP = "sandbox; default-src 'none'";

/** Answer this request with the Content-Security-Policy `policy` instead of the app's: only ever a stricter one, such as
 *  SANDBOX_CSP. `secureHeaders` sets the app's policy after the route has answered; the outermost middleware puts this back. */
export function ownCsp(c: Context, policy: string): void {
  c.set("dpOwnCsp", policy);
}

/** The raw upload (POST /api/attachments, Wave 16a): its body is a file's bytes, so the 5 MB limit and the JSON-only rule skip
 *  exactly this request, and `uploadRefusal` takes their place before anything reads the body. */
export const UPLOAD_PATH = "/api/attachments";
/** The header an upload must carry with the value "1". A page on another site can only send a custom header after a
 *  preflight, which this server never answers with CORS headers, so the browser stops it. */
export const UPLOAD_HEADER = "X-DP-Upload";

/** True for exactly the requests the upload route answers (the same path Hono routes on, after percent-decoding). */
export const isUpload = (c: Context): boolean => c.req.method === "POST" && c.req.path === UPLOAD_PATH;

/** The media type of a Content-Type header: its first part, without parameters, in lower case. */
const mediaType = (ct: string | undefined): string => (ct ?? "").split(";")[0]!.trim().toLowerCase();

/**
 * Why an upload is refused before its body is read, or null. The cross-site rule of the upload, in place of the JSON-only
 * rule (which a form or a text/plain post from another site could not pass, and which a file cannot pass either):
 * - `Content-Type: application/octet-stream` (415 otherwise: a multipart form or text/plain post, which a page on another
 *   site can send without asking first, is refused);
 * - `X-DP-Upload: 1` (403 otherwise: another site's page cannot send it, see UPLOAD_HEADER);
 * - a Content-Length, when sent, of at most 10 MB (413), so an oversized file is refused before a byte is read; a body sent
 *   without one is cut off at 10 MB + 1 byte as it is stored (src/core/attachments.ts).
 * The Host, cross-site and Origin checks before it apply as to every change. Run by `installProtection` (the project's
 * app and the hub's) and again by the route.
 */
export function uploadRefusal(c: Context): { status: 400 | 403 | 413 | 415; detail: string } | null {
  if (mediaType(c.req.header("content-type")) !== "application/octet-stream") {
    return { status: 415, detail: "An upload must be the file's bytes, sent with Content-Type: application/octet-stream." };
  }
  if (c.req.header(UPLOAD_HEADER) !== "1") return { status: 403, detail: `An upload needs the header ${UPLOAD_HEADER}: 1, which a page on another site cannot send.` };
  const length = c.req.header("content-length");
  if (length !== undefined) {
    if (!/^\d{1,15}$/.test(length.trim())) return { status: 400, detail: "The Content-Length header is not a number of bytes." };
    if (Number(length.trim()) > ATTACHMENT_MAX_BYTES) return { status: 413, detail: `The file is larger than ${ATTACHMENT_MAX_BYTES / (1024 * 1024)} MB.` };
  }
  return null;
}

/** Content-Security-Policy for the built UI (no inline scripts; React sets inline styles). */
const CSP = {
  defaultSrc: ["'self'"],
  scriptSrc: ["'self'"],
  styleSrc: ["'self'", "'unsafe-inline'"],
  imgSrc: ["'self'", "data:", "blob:"],
  fontSrc: ["'self'", "data:"],
  connectSrc: ["'self'"],
  workerSrc: ["'self'", "blob:"],
  frameAncestors: ["'none'"],
  baseUri: ["'self'"],
  formAction: ["'self'"],
};

/** "host[:port]" as a URL with `protocol` would normalise it (lower case, default port dropped), or null. */
function normHost(host: string, protocol = "http:"): URL | null {
  try {
    return new URL(`${protocol}//${host}`);
  } catch {
    return null;
  }
}

/** The Host the request was sent to (the header; the request URL when there is none, as in tests). */
const requestHost = (c: Context): string => c.req.header("host") ?? new URL(c.req.url).host;

function isJsonType(ct: string | undefined): boolean {
  return mediaType(ct) === "application/json";
}

/** Install the protection middleware, in order, on `app`. */
export function installProtection(app: Hono, opts: { allowedHosts?: string[] | null }): void {
  // Outermost, so it runs last: `secureHeaders` below sets the app's policy on every answer, over one a route chose.
  app.use("*", async (c, next) => {
    await next();
    const own = c.get("dpOwnCsp");
    if (own) c.res.headers.set("Content-Security-Policy", own);
  });

  app.use(
    "*",
    secureHeaders({
      contentSecurityPolicy: CSP,
      xFrameOptions: "DENY",
      referrerPolicy: "no-referrer",
      strictTransportSecurity: false, // plain HTTP on a local port
    }),
  );

  // DNS rebinding: a page on evil.example whose name resolves to 127.0.0.1 sends Host: evil.example.
  const allowedHosts = opts.allowedHosts === undefined ? LOOPBACK_HOSTS : opts.allowedHosts;
  const hostSet = allowedHosts ? new Set(allowedHosts.map((h) => h.toLowerCase())) : null;
  // Names the user added (--allow-host): a proxy in front may rewrite Host, so the page's Origin
  // carries the public name while Host is the local one.
  const extraHosts = new Set([...(hostSet ?? [])].filter((h) => !LOOPBACK_HOSTS.includes(h) && !/^127\./.test(h)));
  if (hostSet) {
    app.use("*", async (c, next) => {
      const name = normHost(requestHost(c))?.hostname;
      if (!name || !hostSet.has(name)) return c.json({ detail: "This server only answers requests addressed to localhost." }, 403);
      await next();
    });
  }

  // Cross-site requests: another site's page must not change the model or the code folder.
  // A read is refused too when the browser says it comes from another site or another origin on this site (another localhost port
  // is "same-site"): a page there must not read the model, the code or the people. "same-origin" (the app), "none" (a typed
  // address) and no header at all (the CLI, scripts, the Vite dev proxy) pass. The UI files outside /api are not covered.
  app.use("/api/*", async (c, next) => {
    const site = c.req.header("sec-fetch-site")?.toLowerCase();
    if (SAFE_METHODS.has(c.req.method)) {
      if ((c.req.method === "GET" || c.req.method === "HEAD") && (site === "cross-site" || site === "same-site")) {
        return c.json({ detail: "Cross-site requests are not allowed." }, 403);
      }
    } else {
      if (site === "cross-site") {
        return c.json({ detail: "Cross-site requests are not allowed." }, 403);
      }
      const origin = c.req.header("origin");
      if (origin !== undefined) {
        // Same origin: the page's host:port is the one this request was sent to ("null" never is).
        let o: URL | null = null;
        try {
          o = new URL(origin);
        } catch {
          /* "null" or garbage */
        }
        const sameOrigin = o !== null && (o.protocol === "http:" || o.protocol === "https:") && (o.host === normHost(requestHost(c), o.protocol)?.host || extraHosts.has(o.hostname));
        if (!sameOrigin) return c.json({ detail: "Cross-origin requests are not allowed." }, 403);
      }
    }
    await next();
  });

  // The upload (and nothing else) skips the 5 MB limit: its own limit is 10 MB, checked by `uploadRefusal` and as it is stored.
  const limit = bodyLimit({ maxSize: MAX_BODY_BYTES, onError: (c) => c.json({ detail: "The request body is too large (over 5 MB)." }, 413) });
  app.use("/api/*", (c, next) => (isUpload(c) ? next() : limit(c, next)));

  // A request body must be JSON. A web page can send a text/plain POST without asking first; it
  // cannot send application/json to another origin without a preflight, which this server refuses.
  // The upload instead needs application/octet-stream and a custom header (`uploadRefusal`); its body is not read here.
  app.use("/api/*", async (c, next) => {
    if (isUpload(c)) {
      const refused = uploadRefusal(c);
      if (refused) return c.json({ detail: refused.detail }, refused.status);
      return next();
    }
    if (!SAFE_METHODS.has(c.req.method) && c.req.raw.body) {
      const text = await c.req.text(); // cached: handlers read it again
      if (text.length && !isJsonType(c.req.header("content-type"))) {
        return c.json({ detail: "The request body must be JSON (Content-Type: application/json)." }, 415);
      }
    }
    await next();
  });
}
