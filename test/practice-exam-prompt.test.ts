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
  it("is offered to the student with Subject, topics, length and solutions arguments", async () => {
    const { colzes: c } = await colzes();
    const { prompts } = await c.client.listPrompts();
    const prompt = prompts.find((p) => p.name === "practice_exam");

    expect(prompt?.title).toBe("Practice Exam");
    expect(prompt?.description).toMatch(/Practice Exam/);
    expect(prompt?.arguments?.map((a) => [a.name, a.required ?? false])).toEqual([
      ["subject", true],
      ["topics", false],
      ["length", false],
      ["solutions", false],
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

  it("makes no UPCommons requests", async () => {
    const { stub, colzes: c } = await colzes();
    const before = (["discover", "content", "auth", "unknown"] as const).map((k) => stub.requestsOf(k).length);
    await c.client.getPrompt({ name: "practice_exam", arguments: { subject: "Física I", solutions: "yes" } });
    expect((["discover", "content", "auth", "unknown"] as const).map((k) => stub.requestsOf(k).length)).toEqual(before);
  });
});
