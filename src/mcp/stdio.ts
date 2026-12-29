/**
 * Standard output while `dp mcp` runs (Wave 36, PRO-12): it holds messages of the protocol and nothing else, because an AI app cannot read
 * anything after a line that is none. So `takeStdout` keeps it for the protocol, before the app is built: whatever else writes there from then
 * on (`console.log` too, which goes through the same function) comes out on standard error, where AI apps keep a server's log.
 */

import { Writable } from "node:stream";

export function takeStdout(): Writable {
  const { stdout, stderr } = process;
  const write = stdout.write.bind(stdout);
  // The two functions take the same: a text or bytes, an encoding, and what to call when it is written.
  stdout.write = stderr.write.bind(stderr) as typeof stdout.write;
  // An AI app that is gone: the one who writes hears it through the callback, and without a listener it would end the process with a stack.
  stdout.on("error", () => undefined);
  return new Writable({ write: (chunk: Buffer, _encoding, done) => void write(chunk, done) });
}
