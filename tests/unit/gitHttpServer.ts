/** A git server over https on this computer, in front of `git http-backend`: for the unit tests of pushing (gitServerFixture.ts) and the browser tests. It knows no test runner. */

import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import https from "node:https";
import type { AddressInfo } from "node:net";
import path from "node:path";

/** When the server asks for a sign-in. */
export type Asks =
  | "always"
  | "to-push" // anyone may read, as in a public repository
  | "late" // only at the second request of a push, after git ran the pre-push hook
  | "never";

export interface GitServerOptions {
  asks?: Asks;
  /** The one sign-in it takes. */
  user?: string;
  password?: string;
  /** Answer instead of git: true when the request was dealt with. */
  before?: (req: IncomingMessage, res: ServerResponse) => boolean;
  /** Take the push whole, then end the connection without an answer. */
  cutAfterPush?: boolean;
}

export interface GitServer {
  /** "https://127.0.0.1:<port>" */
  url: string;
  /** "127.0.0.1:<port>" */
  host: string;
  /** The folder of its repositories. */
  root: string;
  options: GitServerOptions;
  /** What was asked of it: "GET /shop.git/info/refs?service=git-upload-pack", and the sign-in that came along. */
  requests: { line: string; signIn: string | null }[];
  close(): Promise<void>;
}

/** A certificate for 127.0.0.1 that nobody else trusts. */
export interface OwnCertificate {
  key: Buffer;
  cert: Buffer;
  /** Its file: what git must be told to trust (GIT_SSL_CAINFO). */
  file: string;
}
export function makeCertificate(dir: string): OwnCertificate {
  const [key, cert, conf] = ["key.pem", "cert.pem", "openssl.cnf"].map((f) => path.join(dir, f)) as [string, string, string]; // three names, three files
  fs.writeFileSync(conf, "[req]\ndistinguished_name=dn\nx509_extensions=ext\nprompt=no\n[dn]\nCN=127.0.0.1\n[ext]\nsubjectAltName=IP:127.0.0.1\nbasicConstraints=critical,CA:TRUE\n");
  execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "2", "-config", conf, "-keyout", key, "-out", cert], { stdio: "ignore" });
  return { key: fs.readFileSync(key), cert: fs.readFileSync(cert), file: cert };
}

/** Start one that serves the repositories in the folder `root`. Whoever starts it ends it. */
export async function startGitServer({ key, cert }: OwnCertificate, root: string, options: GitServerOptions = {}): Promise<GitServer> {
  const backend = path.join(execFileSync("git", ["--exec-path"], { encoding: "utf-8" }).trim(), "git-http-backend");
  const requests: GitServer["requests"] = [];

  const server = https.createServer({ key, cert }, (req, res) => {
    const { asks = "always", user = "git", password = "", before, cutAfterPush } = self.options;
    const sent = /^Basic (.+)$/.exec(req.headers.authorization ?? "")?.[1];
    const signIn = sent === undefined ? null : Buffer.from(sent, "base64").toString("utf-8");
    requests.push({ line: `${req.method} ${req.url}`, signIn });
    if (before?.(req, res)) return;
    const url = new URL(req.url ?? "/", "https://127.0.0.1");
    const pushes = req.method === "POST" && url.pathname.endsWith("/git-receive-pack");
    const forPush = pushes || url.searchParams.get("service") === "git-receive-pack";
    const known = signIn === `${user}:${password}`;
    if (!known && (asks === "always" || (asks === "to-push" && forPush) || (asks === "late" && pushes))) {
      req.resume();
      res.writeHead(401, { "WWW-Authenticate": 'Basic realm="git"' }).end("Sign in.\n");
      return;
    }
    const cgi = spawn(backend, [], {
      env: {
        ...process.env,
        GIT_PROJECT_ROOT: root,
        GIT_HTTP_EXPORT_ALL: "1",
        GIT_CONFIG_COUNT: "1",
        GIT_CONFIG_KEY_0: "http.receivepack",
        GIT_CONFIG_VALUE_0: "true",
        PATH_INFO: decodeURIComponent(url.pathname),
        QUERY_STRING: url.search.slice(1),
        REQUEST_METHOD: req.method,
        CONTENT_TYPE: req.headers["content-type"] ?? "",
        HTTP_CONTENT_ENCODING: String(req.headers["content-encoding"] ?? ""),
        GIT_PROTOCOL: String(req.headers["git-protocol"] ?? ""),
      },
      stdio: ["pipe", "pipe", "ignore"],
    });
    cgi.stdin.on("error", () => {});
    req.pipe(cgi.stdin);
    const out: Buffer[] = [];
    cgi.stdout.on("data", (b: Buffer) => out.push(b));
    cgi.on("close", () => {
      if (cutAfterPush && pushes) return void res.destroy();
      const all = Buffer.concat(out);
      const end = all.indexOf("\r\n\r\n");
      const headers = Object.fromEntries(
        all
          .subarray(0, Math.max(0, end))
          .toString("utf-8")
          .split("\r\n")
          .map((l) => [l.slice(0, l.indexOf(":")), l.slice(l.indexOf(":") + 1).trim()]),
      );
      const { Status: status = "200", ...rest } = headers;
      res.writeHead(Number.parseInt(status, 10), rest).end(all.subarray(end + 4));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const host = `127.0.0.1:${(server.address() as AddressInfo).port}`; // a server on a port has such an address
  const self: GitServer = {
    url: `https://${host}`,
    host,
    root,
    options,
    requests,
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
  return self;
}

/** An empty repository on a server, or anywhere: its folder. */
export function bareRepo(root: string, name = "shop.git"): string {
  const dir = path.join(root, name);
  execFileSync("git", ["init", "-q", "--bare", "-b", "main", "--template=", dir]);
  return dir;
}
