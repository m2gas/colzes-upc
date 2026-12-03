import { chmodSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { describe, expect, it, onTestFinished } from "vitest";
import { openWithSystem, type OpenFile } from "../src/open-file.js";
import { PracticeExamRegistry } from "../src/practice-exam-session.js";
import { Store } from "../src/store/store.js";
import { registerAddPracticeExamSolutions } from "../src/tools/add-practice-exam-solutions.js";
import type { ToolContext } from "../src/tools/context.js";
import { registerSavePracticeExam } from "../src/tools/save-practice-exam.js";
import { OPEN_WITH_TEXT, RESTRICTED } from "./fixtures/upcommons/contents.js";
import { buildSeedFrom, useTempDir, useUpcommonsStub } from "./support/harness.js";

/**
 * Minimal MCP harness that wires both `save_practice_exam` and
 * `add_practice_exam_solutions` against a real seeded Store and a session-scoped
 * `PracticeExamRegistry` (wired into `createColzes` in ticket 06).
 */
async function setupTools(options: { openFile?: OpenFile; maxRegistryEntries?: number } = {}) {
  const stub = await useUpcommonsStub();
  const { seedPath } = await buildSeedFrom(stub);
  const dataDir = useTempDir("colzes-od-data-");
  const defaultDir = useTempDir("colzes-od-out-");
  const store = Store.open(dataDir);
  store.loadSeed(readFileSync(seedPath, "utf8"));
  const registry = new PracticeExamRegistry(options.maxRegistryEntries);

  const server = new McpServer({ name: "colzes-test", version: "0.0.0" });
  const ctx = {
    store,
    practiceExams: {
      defaultDir,
      open: options.openFile ?? (async () => false),
      registry,
    },
  } as unknown as ToolContext;

  registerSavePracticeExam(server, ctx);
  registerAddPracticeExamSolutions(server, ctx);

  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "colzes-test-client", version: "0.0.0" });
  await server.connect(serverTransport);
  await client.connect(clientTransport);

  onTestFinished(async () => {
    await client.close();
    await server.close();
    store.close();
  });

  const callToolRaw = async (name: string, args: Record<string, unknown> = {}) =>
    (await client.callTool({ name, arguments: args })) as CallToolResult;

  const callTool = async <T = any>(name: string, args: Record<string, unknown> = {}): Promise<T> => {
    const res = await callToolRaw(name, args);
    if (res.isError) throw new Error(`${name} failed: ${JSON.stringify(res.content)}`);
    return res.structuredContent as T;
  };

  return { callTool, callToolRaw, registry, defaultDir };
}

describe("PracticeExamRegistry", () => {
  it("caps stored entries at the configured maximum (default 50) by evicting oldest", () => {
    const reg = new PracticeExamRegistry(3);
    const page = {
      title: "T",
      subjectCode: "240016",
      language: "ca" as const,
      date: "2026-12-03",
      questions: [],
    };
    const h1 = reg.register({ path: "/1.html", url: "file:///1.html", page });
    const h2 = reg.register({ path: "/2.html", url: "file:///2.html", page });
    const h3 = reg.register({ path: "/3.html", url: "file:///3.html", page });
    const h4 = reg.register({ path: "/4.html", url: "file:///4.html", page });

    expect(reg.size).toBe(3);
    expect(reg.get(h1)).toBeUndefined();
    expect(reg.get(h2)?.path).toBe("/2.html");
    expect(reg.get(h3)?.path).toBe("/3.html");
    expect(reg.get(h4)?.path).toBe("/4.html");
  });
});

describe("save_practice_exam Markdown, aliases, sanitization & on-demand solutions", () => {
  it("renders Markdown questions, deduplicates top-level source_exam_ids + source_indices, supports $/$$ and opens citations in new tabs", async () => {
    const { callTool } = await setupTools();
    const res = await callTool("save_practice_exam", {
      title: "Física I: Simulacre",
      subject_code: "240016",
      language: "català",
      source_exam_ids: [`  ${OPEN_WITH_TEXT.toUpperCase()}  `, RESTRICTED],
      questions: [
        {
          body: "### Cinemàtica\n\nSigui $x < 5$ i:\n\n$$v_f = v_0 + a t$$\n\na) Calcula $v_f$.\nb) Comprova $v_f < 10$.",
          marks: "3 punts",
          source_indices: [1],
        },
        {
          body: "Segona pregunta amb diagrama:\n\n<svg viewBox=\"0 0 10 10\"><style>.a{fill:red}</style><circle r=\"3\"/></svg>",
          source_indices: [1, 2],
          source_exam_ids: [OPEN_WITH_TEXT], // duplicate of index 1 should deduplicate
        },
      ],
    });

    expect(res.exam_handle).toEqual(expect.any(String));
    expect(res.exam_handle.length).toBeGreaterThanOrEqual(12);
    expect(res.solutions_included).toBe(false);
    expect(res.warnings).toEqual(["Question 2: Stripped <style> element."]);

    const html = readFileSync(res.path, "utf8");
    expect(html).toContain('<html lang="ca">');
    expect(html).toContain("<h3>Cinemàtica</h3>");
    expect(html).toContain("$x \\lt 5$");
    expect(html).toContain("$$v_f = v_0 + a t$$");
    expect(html).toContain('<ol type="a">');
    expect(html).toContain('<svg viewBox="0 0 10 10"><circle r="3"/></svg>');
    expect(html).not.toContain("<style>.a{fill:red}</style>");

    // KaTeX delimiters: $$ before $ alongside \[ and \(
    const delimStart = html.indexOf("delimiters:[");
    const delimLine = html.slice(delimStart, html.indexOf("\n", delimStart));
    expect(delimLine.indexOf('left:"$$"')).toBeGreaterThan(-1);
    expect(delimLine.indexOf('left:"$"')).toBeGreaterThan(delimLine.indexOf('left:"$$"'));
    expect(delimLine).toContain('left:"\\\\["');
    expect(delimLine).toContain('left:"\\\\("');

    // Citation links open in a new tab
    expect(html).toMatch(/<p class="cz-cite">.*target="_blank" rel="noopener"/);
    expect(html).toContain('all(".cz-sources a").forEach(a=>{a.target="_blank";a.rel="noopener"})');

    // Deduplicated citation in question 2: only 2 links inside question 2's .cz-cite
    const q2Cite = html.slice(html.indexOf('id="cz-q2"'));
    const q2CiteLine = /<p class="cz-cite">.*?<\/p>/.exec(q2Cite)![0];
    expect(q2CiteLine.match(/<a /g)).toHaveLength(2);

    // Subtle localized on-demand note present (and hidden in print)
    expect(html).toContain('<p class="cz-ondemand">Solucions disponibles sota demanda');
    expect(html).toContain(".cz-ondemand{display:none!important}");
  });

  it("normalizes language aliases (ca/es/en) and localizes the on-demand note", async () => {
    const { callTool, callToolRaw } = await setupTools();

    const cases: Array<[string, string, string]> = [
      ["cat", "ca", "Solucions disponibles sota demanda"],
      ["catalan", "ca", "Solucions disponibles sota demanda"],
      ["spa", "es", "Soluciones disponibles bajo demanda"],
      ["español", "es", "Soluciones disponibles bajo demanda"],
      ["castellà", "es", "Soluciones disponibles bajo demanda"],
      ["spanish", "es", "Soluciones disponibles bajo demanda"],
      ["eng", "en", "Solutions are available on demand"],
      ["english", "en", "Solutions are available on demand"],
    ];

    for (const [alias, expectedLang, expectedNote] of cases) {
      const { path } = await callTool("save_practice_exam", {
        title: "Exam",
        subject_code: "240016",
        language: alias,
        questions: [{ body: "Q1", source_exam_ids: [OPEN_WITH_TEXT] }],
      });
      const html = readFileSync(path, "utf8");
      expect(html).toContain(`<html lang="${expectedLang}">`);
      expect(html).toContain(expectedNote);
    }

    // Opting out of the on-demand note omits it
    const { path: noNotePath } = await callTool("save_practice_exam", {
      title: "Exam",
      subject_code: "240016",
      language: "en",
      solutions_on_demand: false,
      questions: [{ body: "Q1", source_exam_ids: [OPEN_WITH_TEXT] }],
    });
    expect(readFileSync(noNotePath, "utf8")).not.toContain('class="cz-ondemand"');

    // Unsupported language still returns an error
    const bad = await callToolRaw("save_practice_exam", {
      title: "Exam",
      subject_code: "240016",
      language: "klingon",
      questions: [{ body: "Q1", source_exam_ids: [OPEN_WITH_TEXT] }],
    });
    expect(bad.isError).toBe(true);
  });

  it("expands ~ in directory while still rejecting relative paths", async () => {
    const { callTool, callToolRaw } = await setupTools();
    // Create a temp dir inside a unique relative path under homedir? Better: test with a temp dir cleaned up after.
    const uniqueSub = `.colzes-tilde-test-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const expectedDir = join(homedir(), uniqueSub);
    const { rmSync } = await import("node:fs");
    onTestFinished(() => rmSync(expectedDir, { recursive: true, force: true }));

    const res = await callTool("save_practice_exam", {
      title: "Tilde test",
      subject_code: "240016",
      language: "en",
      directory: `~/${uniqueSub}`,
      questions: [{ body: "Q1", source_exam_ids: [OPEN_WITH_TEXT] }],
    });
    expect(dirname(res.path)).toBe(expectedDir);

    const rel = await callToolRaw("save_practice_exam", {
      title: "Relative test",
      subject_code: "240016",
      language: "en",
      directory: "relative/folder",
      questions: [{ body: "Q1", source_exam_ids: [OPEN_WITH_TEXT] }],
    });
    expect(rel.isError).toBe(true);
  });

  it("atomically adds Markdown and HTML solutions via add_practice_exam_solutions and preserves incremental updates", async () => {
    const opened: string[] = [];
    const { callTool } = await setupTools({ openFile: async (p) => opened.push(p) > 0 });

    const saved = await callTool("save_practice_exam", {
      title: "Física I",
      subject_code: "240016",
      language: "ca",
      source_exam_ids: [OPEN_WITH_TEXT],
      questions: [
        { body: "Primera pregunta: $x < 1$.", source_indices: [1] },
        { body: "Segona pregunta.", source_indices: [1] },
      ],
    });
    expect(opened).toEqual([saved.path]);
    expect(readFileSync(saved.path, "utf8")).not.toContain("<details");
    expect(readFileSync(saved.path, "utf8")).toContain('class="cz-ondemand"');

    // Add solution for Q1 in Markdown (open defaults to false)
    const firstUpdate = await callTool("add_practice_exam_solutions", {
      exam_handle: saved.exam_handle,
      solutions: [{ question_number: 1, solution: "Com que $x < 1$, tenim **resultat**: $$y = 2x$$" }],
    });
    expect(firstUpdate.path).toBe(saved.path);
    expect(firstUpdate.url).toBe(saved.url);
    expect(firstUpdate.updated_questions).toBe(1);
    expect(firstUpdate.total_questions).toBe(2);
    expect(firstUpdate.opened).toBe(false);
    expect(firstUpdate.message).toMatch(/reload/i);
    expect(opened).toEqual([saved.path]); // did not re-open

    const htmlAfter1 = readFileSync(saved.path, "utf8");
    expect(htmlAfter1).toContain('<details class="cz-sol" data-q="1">');
    expect(htmlAfter1).toContain("$x \\lt 1$");
    expect(htmlAfter1).toContain("<strong>resultat</strong>");
    expect(htmlAfter1).not.toContain('class="cz-ondemand"');
    expect(htmlAfter1).not.toContain('data-q="2"');

    // Add solution for Q2 as HTML with benign <style> and open: true — Q1 solution must remain!
    const secondUpdate = await callTool("add_practice_exam_solutions", {
      exam_handle: saved.exam_handle,
      solutions: [{ question_number: 2, solution_html: "<style>.x{}</style><p>Solució 2.</p>" }],
      open: true,
    });
    expect(secondUpdate.updated_questions).toBe(1);
    expect(secondUpdate.total_questions).toBe(2);
    expect(secondUpdate.opened).toBe(true);
    expect(secondUpdate.warnings).toEqual(["Question 2 solution: Stripped <style> element."]);
    expect(opened).toEqual([saved.path, saved.path]);

    const htmlAfter2 = readFileSync(saved.path, "utf8");
    expect(htmlAfter2).toContain('<details class="cz-sol" data-q="1">');
    expect(htmlAfter2).toContain('<details class="cz-sol" data-q="2">');
    expect(htmlAfter2).toContain("<p>Solució 2.</p>");
    expect(htmlAfter2).not.toContain("<style>.x{}</style>");
  });

  it("rejects unknown handles, arbitrary paths, out-of-range questions, and dangerous tags without corrupting the file", async () => {
    const { callTool, callToolRaw } = await setupTools();
    const saved = await callTool("save_practice_exam", {
      title: "Security check",
      subject_code: "240016",
      language: "en",
      questions: [{ body: "Q1", source_exam_ids: [OPEN_WITH_TEXT] }],
    });
    const before = readFileSync(saved.path, "utf8");

    // Arbitrary file path passed as exam_handle is rejected
    const arbitrary = await callToolRaw("add_practice_exam_solutions", {
      exam_handle: saved.path,
      solutions: [{ question_number: 1, solution: "Nope" }],
    });
    expect(arbitrary.isError).toBe(true);

    // Out of range question_number
    const oob = await callToolRaw("add_practice_exam_solutions", {
      exam_handle: saved.exam_handle,
      solutions: [{ question_number: 2, solution: "Nope" }],
    });
    expect(oob.isError).toBe(true);

    // Dangerous <script> inside solution is rejected
    const xss = await callToolRaw("add_practice_exam_solutions", {
      exam_handle: saved.exam_handle,
      solutions: [{ question_number: 1, solution_html: "<p>Hi</p><script>alert(1)</script>" }],
    });
    expect(xss.isError).toBe(true);
    expect(JSON.stringify(xss.content)).toContain("<script>");

    // Original file is completely untouched
    expect(readFileSync(saved.path, "utf8")).toBe(before);
  });

  it("supports inline Markdown solutions in save_practice_exam and validates source_indices and body/html presence", async () => {
    const { callTool, callToolRaw } = await setupTools();

    const inline = await callTool("save_practice_exam", {
      title: "Inline Markdown solutions",
      subject_code: "240016",
      language: "en",
      source_exam_ids: [OPEN_WITH_TEXT],
      questions: [
        {
          body: "Solve $x < 2$.",
          solution: "Answer: **all $x < 2$**.",
          source_indices: [1],
        },
      ],
    });
    expect(inline.solutions_included).toBe(true);
    const html = readFileSync(inline.path, "utf8");
    expect(html).toContain('<details class="cz-sol" data-q="1">');
    expect(html).toContain("<strong>all $x \\lt 2$</strong>");
    expect(html).not.toContain('class="cz-ondemand"');

    // Out-of-range source_indices
    const badIndex = await callToolRaw("save_practice_exam", {
      title: "Bad index",
      subject_code: "240016",
      language: "en",
      source_exam_ids: [OPEN_WITH_TEXT],
      questions: [{ body: "Q1", source_indices: [2] }],
    });
    expect(badIndex.isError).toBe(true);

    // Missing both body and html
    const emptyBody = await callToolRaw("save_practice_exam", {
      title: "Missing body",
      subject_code: "240016",
      language: "en",
      questions: [{ source_exam_ids: [OPEN_WITH_TEXT] }],
    });
    expect(emptyBody.isError).toBe(true);
  });
});

describe("openWithSystem settle delay", () => {
  it.skipIf(process.platform === "win32")("settles in ~300 ms when the launcher stays running", async () => {
    const bin = useTempDir();
    const launcher = join(bin, "xdg-open");
    writeFileSync(launcher, "#!/bin/sh\nsleep 2\n");
    chmodSync(launcher, 0o755);

    const start = Date.now();
    const opened = await openWithSystem(join(bin, "exam.html"), { DISPLAY: ":0", PATH: `${bin}:${process.env.PATH}` }, "linux");
    const elapsed = Date.now() - start;

    expect(opened).toBe(true);
    expect(elapsed).toBeGreaterThanOrEqual(250);
    expect(elapsed).toBeLessThan(1000);
  });
});
