import { chmodSync, mkdirSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { OPEN_WITH_TEXT, RESTRICTED } from "./fixtures/upcommons/contents.js";
import { modesUnder, loosenModes, octal, sharedEntries, useUmask } from "./support/file-modes.js";
import { buildSeedFrom, startColzes, useTempDir, useUpcommonsStub } from "./support/harness.js";
import { sessionFilePath } from "../src/session/token-file.js";

/**
 * ADR 0001: restricted Exams are cached only for the student who downloaded
 * them. Everything Colzes keeps in the data dir must be unreadable by other
 * local users, whatever the umask. POSIX modes don't apply on Windows.
 */
describe.skipIf(process.platform === "win32")("data dir privacy", () => {
  async function etseib() {
    const stub = await useUpcommonsStub();
    const { seedPath } = await buildSeedFrom(stub);
    return { stub, seedPath };
  }

  /** Reads an Exam and its PDF, so both are on disk. */
  const readWithPdf = async (colzes: Awaited<ReturnType<typeof startColzes>>, exam_id: string) => {
    const { pdf_resource_uri } = await colzes.callTool("get_exam", { exam_id });
    await colzes.client.readResource({ uri: pdf_resource_uri });
  };

  const privateModes = (dir: string) =>
    modesUnder(dir).map((e) => ({ ...e, mode: octal(e.mode) }));

  it("keeps the dir, PDFs, database and session private when the server creates the dir under a permissive umask", async () => {
    const { stub, seedPath } = await etseib();
    useUmask(0o002);
    // The MCP client starts the server before any `colzes login`, so the server creates the dir.
    const dataDir = join(useTempDir(), "colzes");
    const first = await startColzes({ stub, seedPath, dataDir });
    await readWithPdf(first, OPEN_WITH_TEXT);

    expect(sharedEntries(dataDir)).toEqual([]);
    expect(privateModes(dataDir)).toEqual(
      expect.arrayContaining([
        { path: ".", kind: "dir", mode: "700" },
        { path: expect.stringMatching(/^[^/]+$/), kind: "dir", mode: "700" }, // where the PDFs live
        { path: expect.stringMatching(/\/[0-9a-f-]{36}\.pdf$/), kind: "file", mode: "600" },
        { path: expect.stringMatching(/\.sqlite$/), kind: "file", mode: "600" },
        { path: expect.stringMatching(/\.sqlite-wal$/), kind: "file", mode: "600" },
        { path: expect.stringMatching(/\.sqlite-shm$/), kind: "file", mode: "600" },
      ]),
    );
    await first.close();

    // Then the student logs in and reads a restricted Exam.
    const second = await startColzes({ stub, seedPath, dataDir, sessionToken: stub.issueToken() });
    await readWithPdf(second, RESTRICTED);
    expect(sharedEntries(dataDir)).toEqual([]);
    expect(privateModes(dataDir)).toContainEqual({
      path: relative(dataDir, sessionFilePath(dataDir)),
      kind: "file",
      mode: "600",
    });
    expect(modesUnder(dataDir).filter((e) => e.path.endsWith(".pdf"))).toHaveLength(2);
  });

  it("tightens a data dir an older Colzes left group- and world-accessible, without widening anything", async () => {
    const { stub, seedPath } = await etseib();
    const dataDir = join(useTempDir(), "colzes");
    const before = await startColzes({ stub, seedPath, dataDir, sessionToken: stub.issueToken() });
    await readWithPdf(before, OPEN_WITH_TEXT);
    await readWithPdf(before, RESTRICTED);
    await before.close();

    loosenModes(dataDir);
    const [readOnlyPdf] = modesUnder(dataDir).filter((e) => e.path.endsWith(".pdf"));
    chmodSync(join(dataDir, readOnlyPdf!.path), 0o444);
    // A symlink in the data dir to something outside it: never followed.
    const outside = join(useTempDir(), "outside.txt");
    writeFileSync(outside, "not Colzes'");
    chmodSync(outside, 0o644);
    const pdfDir = join(dataDir, readOnlyPdf!.path, "..");
    symlinkSync(outside, join(pdfDir, "link.pdf"));
    expect(sharedEntries(dataDir).length).toBeGreaterThan(0);

    const after = await startColzes({ stub, seedPath, dataDir });
    expect(sharedEntries(dataDir).filter((e) => e.kind !== "other")).toEqual([]);
    expect(statSync(join(dataDir, readOnlyPdf!.path)).mode & 0o777).toBe(0o400); // tightened, not widened
    expect(statSync(outside).mode & 0o777).toBe(0o644);
    // Still works as before: the cached Exam is served.
    expect((await after.callTool("get_exam", { exam_id: OPEN_WITH_TEXT })).exam_id).toBe(OPEN_WITH_TEXT);
  });

  it("in the student's own folder (COLZES_DATA_DIR), tightens only Colzes' files and leaves the folder and the rest alone", async () => {
    const { stub, seedPath } = await etseib();
    useUmask(0o002);
    const ownFolder = useTempDir();
    chmodSync(ownFolder, 0o755);
    writeFileSync(join(ownFolder, "notes.txt"), "mine");
    chmodSync(join(ownFolder, "notes.txt"), 0o644);
    mkdirSync(join(ownFolder, "photos"), { mode: 0o755 });
    chmodSync(join(ownFolder, "photos"), 0o755);

    const colzes = await startColzes({ stub, seedPath, dataDir: ownFolder, sessionToken: stub.issueToken() });
    await readWithPdf(colzes, RESTRICTED);

    expect(sharedEntries(ownFolder).map((e) => [e.path, octal(e.mode)])).toEqual([
      [".", "755"],
      ["notes.txt", "644"],
      ["photos", "755"],
    ]);
    expect(modesUnder(ownFolder).filter((e) => e.path.endsWith(".pdf"))).toHaveLength(1);
  });
});
