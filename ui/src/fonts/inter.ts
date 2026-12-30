import cyrillic from "./inter-cyrillic.woff2";
import cyrillicExt from "./inter-cyrillic-ext.woff2";
import greek from "./inter-greek.woff2";
import greekExt from "./inter-greek-ext.woff2";
import latin from "./inter-latin.woff2";
import latinExt from "./inter-latin-ext.woff2";
import vietnamese from "./inter-vietnamese.woff2";
import { FONT_NAME, fontRule, PART_RANGES, partsFor, type FontPart } from "./parts";

// Inter, shipped with dp (OFL.txt is its licence): the same letters on every computer, and nothing is asked of another server. The upright variable
// font only: the few words in italics are slanted by the browser, which costs nothing, where the italic would be 51 KB more for each page.
//
// It is set up by code and not in the stylesheet, because a picture needs the bytes of the font too. In the app each file has an address beside app.js.
// A static export has the bytes in its script, and there they are the only copy: a page opened from disk may not read its own stylesheet, and its page
// policy needs no exception for a font that comes from bytes.

/** Where each part is: an address, or in a static export its bytes as a data: address. An export has the two parts of the Latin letters only, to stay small. */
const FILES: Partial<Record<FontPart, string>> = __DP_EXPORT_BUILD__
  ? { "latin-ext": latinExt, latin }
  : { cyrillic, "cyrillic-ext": cyrillicExt, greek, "greek-ext": greekExt, "latin-ext": latinExt, vietnamese, latin };
const PARTS = Object.keys(FILES) as FontPart[];

const DATA = ";base64,";
/** The bytes of a file that is in the script itself; null: it has an address. */
const heldBytes = (file: string): Uint8Array<ArrayBuffer> | null => (file.startsWith("data:") ? Uint8Array.from(atob(file.slice(file.indexOf(DATA) + DATA.length)), (c) => c.charCodeAt(0)) : null);

const faces = new Map<FontPart, FontFace>();

/**
 * Before the first render. A part is read when a text first needs it; the Latin letters at once, and index.html names that file, so that it is there
 * before the first diagram is. While a part is not there yet its text is missing for a tenth of a second at most, then it is drawn in the font of the
 * computer, and changes only in the first three seconds ("fallback").
 */
export function installFonts(): void {
  for (const part of PARTS) {
    const file = FILES[part]!;
    const face = new FontFace(FONT_NAME, heldBytes(file) ?? `url("${file}") format("woff2")`, { weight: "100 900", unicodeRange: PART_RANGES[part], display: "fallback" });
    document.fonts.add(face);
    faces.set(part, face);
    // Without the font the page is drawn in the one of the computer.
    if (part === "latin") face.load().catch(() => undefined);
  }
}

/**
 * Waits until the font is there for a text that is about to be measured once, and for the texts on the page. It never fails, and it ends after three
 * seconds: without the font, the browser measures in the next one.
 */
export async function fontReady(text: string): Promise<void> {
  const late = new Promise<void>((resolve) => window.setTimeout(resolve, 3000));
  // Not `document.fonts.load(font, text)`: every part has the space, so it would read them all.
  const there = Promise.all([...partsFor(text, PARTS).map((part) => faces.get(part)?.load()), document.fonts.ready]).then(() => undefined);
  await Promise.race([there, late]).catch(() => undefined);
}

function asBase64(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(DATA)[1] ?? "");
    reader.onerror = () => reject(reader.error ?? new Error("The font could not be read."));
    reader.readAsDataURL(file);
  });
}

/** How long a picture waits for a part of the font: it is still made when the server does not answer. */
const PART_MS = 3000;

/** Each part that a picture took, so that the next one asks for nothing. */
const taken = new Map<FontPart, Promise<string>>();
function bytesOf(part: FontPart): Promise<string> {
  const file = FILES[part]!;
  let bytes = taken.get(part);
  if (!bytes) {
    bytes = file.startsWith("data:")
      ? Promise.resolve(file.slice(file.indexOf(DATA) + DATA.length))
      : fetch(file, { signal: AbortSignal.timeout(PART_MS) }).then(async (r) => {
          if (!r.ok) throw new Error("The font could not be read.");
          return asBase64(await r.blob());
        });
    bytes.catch(() => taken.delete(part));
    taken.set(part, bytes);
  }
  return bytes;
}

/** The rules that bring the font into a picture: only the parts that its texts need. A part that cannot be read stays out, and the picture is drawn in the next font. */
export async function fontRulesFor(text: string): Promise<string> {
  const rules = partsFor(text, PARTS).map((part) =>
    bytesOf(part)
      .then((bytes) => fontRule(part, bytes))
      .catch(() => ""),
  );
  return (await Promise.all(rules)).join("");
}
