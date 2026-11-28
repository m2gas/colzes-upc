import { describe, expect, it } from "vitest";
import { buildSeedFrom, startColzes, useUpcommonsStub } from "./support/harness.js";

async function colzes() {
  const stub = await useUpcommonsStub();
  const { seedPath } = await buildSeedFrom(stub);
  return { stub, colzes: await startColzes({ stub, seedPath }) };
}

async function practiceExamText(args: Record<string, string>) {
  const { colzes: c } = await colzes();
  const { messages } = await c.client.getPrompt({ name: "practice_exam", arguments: args });
  expect(messages).toHaveLength(1);
  expect(messages[0]!.role).toBe("user");
  const content = messages[0]!.content;
  if (content.type !== "text") throw new Error(`expected text, got ${content.type}`);
  return content.text;
}

describe("practice_exam prompt", () => {
  it("is offered to the student with Subject, topics, length, count, solutions and format arguments", async () => {
    const { colzes: c } = await colzes();
    const { prompts } = await c.client.listPrompts();
    const prompt = prompts.find((p) => p.name === "practice_exam");

    expect(prompt?.title).toBe("Practice Exam");
    expect(prompt?.description).toMatch(/Practice Exam/);
    expect(prompt?.arguments?.map((a) => [a.name, a.required ?? false])).toEqual([
      ["subject", true],
      ["topics", false],
      ["length", false],
      ["count", false],
      ["solutions", false],
      ["format", false],
    ]);
  });

  it("carries the student's choices into the instructions", async () => {
    const text = await practiceExamText({
      subject: "Física I",
      topics: "cinemàtica, dinàmica del sòlid rígid",
      length: "4 problems, about 2 hours",
      solutions: "yes",
    });

    expect(text).toContain("Física I");
    expect(text).toContain("cinemàtica, dinàmica del sòlid rígid");
    expect(text).toContain("4 problems, about 2 hours");
    expect(text).toMatch(/worked solution/i);
  });

  it("tells the agent which Colzes tools to use, by their real names", async () => {
    const { colzes: c } = await colzes();
    const { messages } = await c.client.getPrompt({ name: "practice_exam", arguments: { subject: "240016" } });
    const text = (messages[0]!.content as { text: string }).text;
    const { tools } = await c.client.listTools();
    const offered = new Set(tools.map((t) => t.name));

    // Tools that exist today must be named exactly as the server offers them.
    for (const name of ["find_subjects", "list_exams", "search_exams", "get_exam", "sync_subject", "status"]) {
      expect(offered).toContain(name);
      expect(text).toContain(name);
    }
    // search_exams only searches downloaded text; sync_subject downloads a whole Subject first.
    expect(text).toMatch(/search_exams[^\n]*cached/);
    expect(text).toMatch(/search_exams[^\n]*sync_subject/);
    expect(text).toMatch(/kind_counts/);
    expect(text).toMatch(/unknown/);
    // Kinds come from the title, then the downloaded text; syncing a Subject classifies more of them.
    expect(text).toMatch(/kind_source/);
    expect(text).toMatch(/kind[^\n]*sync_subject/);
    expect(text).toMatch(/colzes login/);
  });

  it("asks the agent to search in Catalan, Spanish and English, compose the Practice Exam itself, and cite its Exams", async () => {
    const text = await practiceExamText({ subject: "Física I" });

    expect(text).toMatch(/Catalan, Spanish and English/);
    expect(text).toMatch(/compose the Practice Exam yourself/i);
    expect(text).toMatch(/cite/i);
    expect(text).toMatch(/upcommons_link/);
    for (const kind of ["Final", "Partial", "Resit", "Quiz"]) expect(text).toContain(kind);
  });

  it("leaves out solutions unless the student asks for them, and picks sensible defaults", async () => {
    const text = await practiceExamText({ subject: "Física I", solutions: "no" });

    expect(text).toMatch(/do not include solutions/i);
    expect(text).not.toMatch(/worked solution/i);
    expect(text).toMatch(/every topic/i);
    expect(text).toMatch(/a typical Final/i);
  });

  it("delivers one self-contained HTML file by default, with KaTeX, a print stylesheet and linked citations", async () => {
    const text = await practiceExamText({ subject: "Física I" });

    expect(text).toMatch(/How to deliver it/);
    expect(text).toMatch(/self-contained HTML file/);
    expect(text).toMatch(/practice-exam-<subject code>-<YYYY-MM-DD>\.html/);
    expect(text).toMatch(/double click/);
    expect(text).toMatch(/katex@\d+\.\d+\.\d+\/dist\/katex\.min\.js/); // pinned version
    expect(text).toMatch(/auto-render/);
    expect(text).toMatch(/@media print/);
    expect(text).toMatch(/<a href="<upcommons_link>">/);
    expect(text).toMatch(/full path/);
    // Solutions are on by default: collapsed, and opened for printing.
    expect(text).toMatch(/<details>/);
    expect(text).toMatch(/beforeprint/);
    expect(text).not.toMatch(/\.tex\b/);
    expect(text).not.toMatch(/Markdown/);
  });

  it("gives a fallback when the agent can't write files", async () => {
    const text = await practiceExamText({ subject: "Física I" });
    expect(text).toMatch(/can't write files[^\n]*whole HTML in one code block/);
  });

  it("leaves out the collapsed solutions when the student wants none", async () => {
    const text = await practiceExamText({ subject: "Física I", solutions: "no" });
    expect(text).toMatch(/self-contained HTML file/);
    expect(text).not.toMatch(/<details>/);
  });

  it("typesets a PDF with LaTeX on request, falling back to HTML without a TeX engine", async () => {
    for (const format of ["pdf", "PDF", "latex"]) {
      const text = await practiceExamText({ subject: "Física I", format });
      expect(text).toMatch(/practice-exam-<subject code>-<YYYY-MM-DD>\.tex/);
      expect(text).toMatch(/tectonic/);
      expect(text).toMatch(/pdflatex/);
      expect(text).toMatch(/\\href/);
      // No TeX engine, or the compile fails: still a file the student can open.
      expect(text).toMatch(/deliver it as HTML instead/);
      expect(text).toMatch(/self-contained HTML file/);
    }
  });

  it("writes Markdown only when the student asks for it", async () => {
    const text = await practiceExamText({ subject: "Física I", format: "md" });
    expect(text).toMatch(/practice-exam-<subject code>-<YYYY-MM-DD>\.md/);
    expect(text).not.toMatch(/HTML/);
    expect(await practiceExamText({ subject: "Física I", format: "markdown" })).toBe(text);
  });

  it("falls back to HTML for a format it doesn't know", async () => {
    const unknown = await practiceExamText({ subject: "Física I", format: "docx" });
    expect(unknown).toBe(await practiceExamText({ subject: "Física I" }));
    expect(await practiceExamText({ subject: "Física I", format: "web" })).toBe(unknown);
  });

  it("builds one Practice Exam by default, in one file", async () => {
    const text = await practiceExamText({ subject: "Física I" });
    expect(text).toMatch(/^Build a Practice Exam for me/);
    expect(text).toMatch(/How many: one Practice Exam\./);
    expect(text).toContain("practice-exam-<subject code>-<YYYY-MM-DD>.html");
    expect(text).not.toContain("-<n>");
  });

  it("builds several distinct Practice Exams on request, one numbered file each, without repeating questions", async () => {
    const text = await practiceExamText({ subject: "Física I", count: "3" });
    expect(text).toMatch(/^Build 3 Practice Exams for me/);
    expect(text).toMatch(/3 distinct Practice Exams/);
    expect(text).toMatch(/Don't reuse a question across them/);
    expect(text).toMatch(/difficulty[^\n]*comparable/);
    expect(text).toMatch(/can't support that many[^\n]*tell me why/);
    expect(text).toMatch(/one self-contained HTML file per Practice Exam, named `practice-exam-<subject code>-<YYYY-MM-DD>-<n>\.html` \(n = 1 to 3\)/);
    expect(text).toMatch(/every file's full path/);

    const pdf = await practiceExamText({ subject: "Física I", count: "2", format: "pdf" });
    expect(pdf).toMatch(/practice-exam-<subject code>-<YYYY-MM-DD>-<n>\.tex` \(one per Practice Exam, n = 1 to 2\)/);
    const md = await practiceExamText({ subject: "Física I", count: "2", format: "md" });
    expect(md).toMatch(/one Markdown file per Practice Exam, named `practice-exam-<subject code>-<YYYY-MM-DD>-<n>\.md`/);
  });

  it("reads the count leniently and caps it", async () => {
    const three = await practiceExamText({ subject: "Física I", count: "3" });
    for (const count of ["three", "tres", "3 exams", " 3 "]) {
      expect(await practiceExamText({ subject: "Física I", count })).toBe(three);
    }
    const one = await practiceExamText({ subject: "Física I" });
    for (const count of ["", "0", "-2", "a few"]) {
      expect(await practiceExamText({ subject: "Física I", count })).toBe(one);
    }
    expect(await practiceExamText({ subject: "Física I", count: "50" })).toMatch(/^Build 5 Practice Exams/);
  });

  it("makes no UPCommons requests", async () => {
    const { stub, colzes: c } = await colzes();
    const before = (["discover", "content", "auth", "unknown"] as const).map((k) => stub.requestsOf(k).length);
    await c.client.getPrompt({ name: "practice_exam", arguments: { subject: "Física I", solutions: "yes" } });
    expect((["discover", "content", "auth", "unknown"] as const).map((k) => stub.requestsOf(k).length)).toEqual(before);
  });
});
