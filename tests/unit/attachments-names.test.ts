/** Wave 16a file names: a stored file is attached only under a name that ends in one of its type's extensions (an element, a relationship, a diagram, a comment, a reply, a decision), whatever name the request sends, and the page saves a download under a name that fits the type the server sent (shared/attachmentNames.ts). */
import { describe, expect, it } from "vitest";
import { attachmentTypeOfMime, nameFitsType, nameTypeProblem, savedAttachmentName } from "../../src/shared/attachmentNames.js";
import { ATTACHMENT_TYPE_INFO, ATTACHMENT_TYPES } from "../../src/shared/types.js";
import { client, demoDir, ok } from "./helpers.js";
import { PNG } from "./attachmentFiles.js";

describe("the names a stored file may have", () => {
  it("a name fits a type when it ends in one of the type's extensions, in any letter case", () => {
    expect(nameFitsType("notes.txt", "text")).toBe(true);
    expect(nameFitsType("Runbook.MD", "text")).toBe(true);
    expect(nameFitsType("data.csv", "text")).toBe(true);
    expect(nameFitsType("photo.jpeg", "jpeg")).toBe(true);
    expect(nameFitsType("photo.JPG", "jpeg")).toBe(true);
    expect(nameFitsType("fix-build.bat", "text")).toBe(false);
    expect(nameFitsType("notes.txt.url", "text")).toBe(false);
    expect(nameFitsType("board.pdf", "png")).toBe(false);
    expect(nameFitsType("Runbook", "text")).toBe(false);
  });

  it("the refusal says what the file is and which endings it may have", () => {
    expect(nameTypeProblem("notes.md", "text")).toBeNull();
    expect(nameTypeProblem("fix-build.bat", "text")).toBe('The name "fix-build.bat" does not fit the file: it is text, so its name must end in .txt, .md, .csv or .json.');
    expect(nameTypeProblem("board.pdf", "png")).toBe('The name "board.pdf" does not fit the file: it is a PNG image, so its name must end in .png.');
    expect(nameTypeProblem("photo", "jpeg")).toBe('The name "photo" does not fit the file: it is a JPEG image, so its name must end in .jpg or .jpeg.');
  });

  it("the type of a Content-Type is found by the part before ';', in any letter case; an unknown one has none", () => {
    for (const t of ATTACHMENT_TYPES) expect(attachmentTypeOfMime(ATTACHMENT_TYPE_INFO[t].mime), t).toBe(t);
    expect(attachmentTypeOfMime("text/plain")).toBe("text");
    expect(attachmentTypeOfMime("TEXT/PLAIN; charset=UTF-8")).toBe("text");
    expect(attachmentTypeOfMime(" image/png ")).toBe("png");
    expect(attachmentTypeOfMime("text/html")).toBeUndefined();
    expect(attachmentTypeOfMime("application/octet-stream")).toBeUndefined();
    expect(attachmentTypeOfMime("")).toBeUndefined();
  });

  it("a download keeps a name that fits its type, and any other name gets the type's extension added", () => {
    expect(savedAttachmentName("payments-runbook.md", "text")).toBe("payments-runbook.md");
    expect(savedAttachmentName("Photo.JPEG", "jpeg")).toBe("Photo.JPEG");
    expect(savedAttachmentName("fix-build.bat", "text")).toBe("fix-build.bat.txt");
    expect(savedAttachmentName("open me.url", "text")).toBe("open me.url.txt");
    expect(savedAttachmentName("Q3 plan.jar", "docx")).toBe("Q3 plan.jar.docx");
    expect(savedAttachmentName("the runbook", "text")).toBe("the runbook.txt");
    expect(savedAttachmentName("board.png", "pdf")).toBe("board.png.pdf");
    expect(savedAttachmentName("  ", "png")).toBe("file.png");
    expect(savedAttachmentName("tool.exe", undefined)).toBe("tool.exe.bin");
  });
});

describe("attaching a stored file under a name that does not fit it", () => {
  /** A project with sign-in off, a text file and a PNG in its store. */
  async function setup() {
    const c = client(demoDir());
    const text = (await ok(c.upload("@echo off\necho hello\n", "notes.txt"))).hash as string;
    const png = (await ok(c.upload(PNG, "board.png"))).hash as string;
    return { c, text, png };
  }
  const add = (hash: string, name: string) => ({ add: [{ hash, name }] });

  it("is refused on an element, a relationship and a diagram, and nothing is written", async () => {
    const { c, text, png } = await setup();
    const before = await ok(c.get("/api/state"));
    const rel = before.relationships[0].id;
    for (const [url, hash, name] of [
      ["/api/elements/atm/attachments", text, "fix-build.bat"],
      [`/api/relationships/${rel}/attachments`, text, "open me.url"],
      ["/api/diagrams/landscape/attachments", png, "board.pdf"],
      ["/api/elements/atm/attachments", text, "Runbook"],
    ] as const) {
      const r = await c.post(url, add(hash, name));
      expect(r.status, `${url} ${name}`).toBe(422);
      expect(r.text).toContain(`The name \\"${name}\\" does not fit the file`);
    }
    expect((await ok(c.get("/api/state"))).elements.find((e: { id: string }) => e.id === "atm").attachments ?? []).toEqual([]);
    // A name that fits, in any of the type's endings and letter cases, is taken.
    const okd = await ok(c.post("/api/elements/atm/attachments", { add: [{ hash: text, name: "Notes.MD" }] }));
    expect(okd.attachments).toEqual([expect.objectContaining({ hash: text, name: "Notes.MD", type: "text" })]);
  });

  it("is refused on a comment, a reply and a comment's own files, and on a decision", async () => {
    const { c, text } = await setup();
    const note = { kind: "comment", target: { type: "element", id: "atm" }, text: "see the file" };
    expect((await c.post("/api/comments", { ...note, attachments: add(text, "fix-build.bat") })).status).toBe(422);
    const t = await ok(c.post("/api/comments", note));
    expect((await c.post(`/api/comments/${t.id}/replies`, { text: "here", attachments: add(text, "fix.scf") })).status).toBe(422);
    expect((await c.patch(`/api/comments/${t.id}`, { attachments: add(text, "fix.hta") })).status).toBe(422);
    expect((await ok(c.get("/api/comments"))).threads.find((x: { id: string }) => x.id === t.id)).toMatchObject({ replies: [] });
    expect((await c.post("/api/decisions", { title: "Use a queue", attachments: add(text, "steps.cmd") })).status).toBe(422);
    expect((await c.put("/api/decisions/0001", { attachments: add(text, "steps.ps1") })).status).toBe(422);
    // The same file under a name that fits is attached everywhere.
    await ok(c.patch(`/api/comments/${t.id}`, { attachments: add(text, "notes.txt") }));
    await ok(c.put("/api/decisions/0001", { attachments: add(text, "notes.txt") }));
  });
});
