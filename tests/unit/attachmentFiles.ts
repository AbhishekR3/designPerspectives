/** Sample files for the attachment tests: a PNG, a JPEG, a PDF and a minimal Office zip, built from bytes (no fixtures on disk), and a way to age stored files past the unused grace. */
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { attachmentsPath, UNUSED_GRACE_MS } from "../../src/core/attachments.js";

export const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
export const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]), Buffer.from("JFIF\0\x01\x01\0\0\x01\0\x01\0\0"), Buffer.from([0xff, 0xd9])]);
export const PDF = Buffer.from("%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n");

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (b: Uint8Array): number => {
  let c = 0xffffffff;
  for (const x of b) c = crcTable[(c ^ x) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};

/** A plain zip (stored and deflated entries, no zip64, no comment) of `entries` (name -> bytes). */
export function zip(entries: Record<string, string | Buffer>): Buffer {
  const locals: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const [name, content] of Object.entries(entries)) {
    const data = typeof content === "string" ? Buffer.from(content) : content;
    const packed = zlib.deflateRawSync(data);
    const nm = Buffer.from(name);
    const head = Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50, 0);
    head.writeUInt16LE(20, 4);
    head.writeUInt16LE(8, 8);
    head.writeUInt32LE(crc32(data), 14);
    head.writeUInt32LE(packed.length, 18);
    head.writeUInt32LE(data.length, 22);
    head.writeUInt16LE(nm.length, 26);
    locals.push(head, nm, packed);
    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE(20, 4);
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(8, 10);
    cd.writeUInt32LE(crc32(data), 16);
    cd.writeUInt32LE(packed.length, 20);
    cd.writeUInt32LE(data.length, 24);
    cd.writeUInt16LE(nm.length, 28);
    cd.writeUInt32LE(offset, 42);
    central.push(cd, nm);
    offset += 30 + nm.length + packed.length;
  }
  const cdBytes = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(entries).length, 8);
  end.writeUInt16LE(Object.keys(entries).length, 10);
  end.writeUInt32LE(cdBytes.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cdBytes, end]);
}

const CONTENT_TYPES = '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/></Types>';

/** A minimal Word file: `[Content_Types].xml` and `word/document.xml`; `extra` adds more parts (such as `xl/vbaProject.bin`). */
export const docx = (extra: Record<string, string> = {}): Buffer => zip({ "[Content_Types].xml": CONTENT_TYPES, "word/document.xml": "<w:document/>", ...extra });
/** A minimal Excel file. */
export const xlsx = (extra: Record<string, string> = {}): Buffer => zip({ "[Content_Types].xml": CONTENT_TYPES, "xl/workbook.xml": "<workbook/>", ...extra });

/**
 * Make the stored files of the project at `root` (all of them, or those of `hashes`) as old as if uploaded two days ago:
 * past UNUSED_GRACE_MS, so a file nothing refers to counts as unused (GET /api/attachments, remove-unused, dp check).
 */
export function ageStoredFiles(root: string, hashes?: readonly string[]): void {
  const dir = attachmentsPath(root);
  const then = new Date(Date.now() - 2 * UNUSED_GRACE_MS);
  for (const name of fs.existsSync(dir) ? fs.readdirSync(dir) : []) {
    if (!hashes || hashes.some((h) => name.startsWith(`${h}.`))) fs.utimesSync(path.join(dir, name), then, then);
  }
}
