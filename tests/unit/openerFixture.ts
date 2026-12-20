/** A stand-in for the system's opener (Wave 16b) that records each program it is asked to start and starts nothing, and small files for the open tests. */

import fs from "node:fs";
import path from "node:path";
import type { ChildLike, OpenPlatform, Opener, OpenSpawnOptions } from "../../src/server/openLocal.js";

export interface StubOpener extends Opener {
  /** Each start asked for: the program, its arguments and the spawn options. */
  calls: { command: string; args: string[]; options: OpenSpawnOptions }[];
  /** How many started programs were let go (`unref`). */
  unrefs: number;
}

/**
 * An opener for `platform` that records calls. `inspect`: the macOS check (default: nothing found). `fail`: the error code
 * the start reports instead of starting (as node's spawn does for a program it cannot find).
 */
export function stubOpener(platform: OpenPlatform = "darwin", o: { inspect?: (real: string) => Promise<string | null>; fail?: string } = {}): StubOpener {
  const stub: StubOpener = {
    platform,
    calls: [],
    unrefs: 0,
    inspect: o.inspect ?? (async () => null),
    spawn: (command, args, options) => {
      stub.calls.push({ command, args: [...args], options: { ...options } });
      const child: ChildLike = {
        once: (_event: "spawn", listener: () => void) => {
          if (!o.fail) queueMicrotask(listener);
          return child;
        },
        on: (_event: "error", listener: (e: Error) => void) => {
          if (o.fail) queueMicrotask(() => listener(Object.assign(new Error("spawn failed"), { code: o.fail })));
          return child;
        },
        unref: () => {
          stub.unrefs++;
        },
      };
      return child;
    },
  };
  return stub;
}

/** Write `bytes` to `dir/name` (folders made) and return the path. */
export function put(dir: string, name: string, bytes: string | Buffer, mode?: number): string {
  const file = path.join(dir, name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, bytes);
  if (mode !== undefined) fs.chmodSync(file, mode);
  return file;
}

/** A zip's first local file header naming `entry` (all a content check reads of a zip). */
export function zipStartingWith(entry: string): Buffer {
  const head = Buffer.alloc(30);
  head.writeUInt32LE(0x04034b50, 0);
  head.writeUInt16LE(Buffer.byteLength(entry), 26);
  return Buffer.concat([head, Buffer.from(entry, "latin1"), Buffer.alloc(64)]);
}

/** An OLE file (as .doc, .xls and .ppt are) of 512-byte sectors whose root storage has the class ID `clsid` (16 bytes). */
export function oleWithRoot(clsid: Buffer): Buffer {
  const b = Buffer.alloc(512 * 3);
  Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]).copy(b, 0);
  b.writeUInt16LE(9, 0x1e); // 512-byte sectors
  b.writeUInt32LE(0, 0x30); // the directory starts at sector 0, right after the header
  clsid.copy(b, 512 + 0x50);
  return b;
}

/** The class ID of a Windows installer database ({000C1084-0000-0000-C000-000000000046}) as it is stored. */
export const MSI_CLSID = Buffer.from([0x84, 0x10, 0x0c, 0x00, 0x00, 0x00, 0x00, 0x00, 0xc0, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x46]);

/** A Windows PE program's first bytes: "MZ", the offset of its header, and "PE\0\0" there. */
export function peProgram(): Buffer {
  const b = Buffer.alloc(256);
  b.write("MZ", 0, "latin1");
  b.writeUInt32LE(0x80, 0x3c);
  b.write("PE\0\0", 0x80, "latin1");
  return b;
}
