import { chmodSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { openWithSystem } from "../src/open-file.js";
import { OPEN_WITH_TEXT, RESTRICTED } from "./fixtures/upcommons/contents.js";
import { buildSeedFrom, startColzes, useTempDir, useUpcommonsStub } from "./support/harness.js";

async function setup(openFile?: (path: string) => Promise<boolean>) {
  const stub = await useUpcommonsStub();
  const { seedPath } = await buildSeedFrom(stub);
  return { stub, colzes: await startColzes({ stub, seedPath, openFile }) };
}

const exam = (extra: Record<string, unknown> = {}) => ({
  title: "Física I <pràctica>",
  subject_code: "240016",
  language: "ca",
  questions: [
    { html: "<p>Calcula \\(v_f\\).</p>", marks: "2 punts", solution_html: "<p>\\[v_f = at\\]</p>", source_exam_ids: [OPEN_WITH_TEXT] },
    { html: "<p>Segona.</p>", source_exam_ids: [OPEN_WITH_TEXT, RESTRICTED] },
  ],
  ...extra,
});

describe("save_practice_exam", () => {
  it("saves a page with the questions, collapsed solutions and real citations, and opens it", async () => {
    const opened: string[] = [];
    const { stub, colzes } = await setup(async (path) => opened.push(path) > 0);
    const content = stub.requestsOf("content").length;
    const directory = useTempDir();
    const result = await colzes.callTool("save_practice_exam", exam({ directory }));

    expect(dirname(result.path)).toBe(directory);
    expect(result.path).toMatch(/practice-exam-240016-\d{4}-\d\d-\d\d\.html$/);
    expect(result.url).toMatch(/^file:\/\//);
    expect(result.opened).toBe(true);
    expect(opened).toEqual([result.path]);

    const html = readFileSync(result.path, "utf8");
    expect(html).toContain('<html lang="ca">');
    expect(html).toContain("<title>Física I &lt;pràctica&gt;</title>");
    expect(html).toContain("<p>Calcula \\(v_f\\).</p>");
    expect(html).toMatch(/<h2>Pregunta 1<\/h2><span class="cz-marks">2 punts<\/span>/);
    expect(html).toContain("<h2>Pregunta 2</h2></header>"); // no marks, no empty label
    expect(html.match(/<details[^>]*>/g)).toEqual(['<details class="cz-sol" data-q="1">']);
    expect(html.indexOf("<details")).toBeGreaterThan(html.indexOf("Segona.")); // the script moves it under its question
    expect(html).toMatch(/<span>240016<\/span><span>\d{1,2} (de |d’|d')\S+ del? \d{4}<\/span>/);
    expect(html).toContain("No és un examen oficial de la UPC.");
    expect(html).toMatch(/<a href="https:\/\/hdl\.handle\.net\/2117\/\d+">FÍSICA I \(Examen final, 1r quadrimestre\), \d{4}<\/a>/);
    expect(html.slice(html.indexOf('class="cz-sources"')).match(/<li>/g)).toHaveLength(2);
    expect(html).toMatch(/katex@\d+\.\d+\.\d+\/dist\/katex\.min\.js/);
    expect(html).toMatch(/left:"\\\\\[",right:"\\\\\]",display:true/); // reaches the browser as "\\["
    expect(html).toContain("@media print");
    expect(html).toContain("beforeprint");
    expect(stub.requestsOf("content")).toHaveLength(content);
  });

  it("has one nav link per question, a timer and labels in the page's language, and no solutions section when there are none", async () => {
    const { colzes } = await setup();
    const questions = Array.from({ length: 12 }, () => ({ html: "<p>x</p>", source_exam_ids: [OPEN_WITH_TEXT] }));
    for (const [language, start, next] of [["ca", "Comença", "Següent"], ["es", "Empezar", "Siguiente"], ["en", "Start", "Next"]]) {
      const { path } = await colzes.callTool("save_practice_exam", exam({ language, questions }));
      const html = readFileSync(path, "utf8");
      expect(html.match(/<a href="#cz-q\d+">/g)).toHaveLength(12);
      for (let n = 1; n <= 12; n++) expect(html).toContain(`id="cz-q${n}"`);
      expect(html).toContain(`>${start}</button>`);
      expect(html).toContain(`>${next}</span>`);
      expect(html).toContain('role="timer"');
      expect(html).not.toContain("<details");
      expect(html).not.toContain('class="cz-solutions"');
    }
  });

  it("has one set of dark rules, following the system until the light/dark button says otherwise", async () => {
    const { colzes } = await setup();
    for (const [language, dark, light] of [
      ["ca", "Canvia al mode fosc", "Canvia al mode clar"],
      ["es", "Cambiar al modo oscuro", "Cambiar al modo claro"],
      ["en", "Switch to dark mode", "Switch to light mode"],
    ]) {
      const { path } = await colzes.callTool("save_practice_exam", exam({ language }));
      const html = readFileSync(path, "utf8");
      const button = /<button type="button" id="cz-mode".*?<\/button>/.exec(html)![0];
      for (const label of [dark, light]) expect(button).toContain(`<span class="cz-vh">${label}</span>`);

      expect(html.match(/prefers-color-scheme/g)).toHaveLength(1);
      expect(html).toContain('<style id="cz-dark" media="screen and (prefers-color-scheme:dark)">:root{color-scheme:dark;');
      // Applied before the first paint: ahead of the CDN and of everything the agent wrote.
      const script = html.indexOf('localStorage.getItem(key)');
      expect(script).toBeGreaterThan(html.indexOf('id="cz-dark"'));
      expect(script).toBeLessThan(html.indexOf("<link"));
      expect(html).toContain("html:not(.cz-modes) .cz-mode{display:none!important}"); // no script, no button
    }
  });

  it("loads pinned files from the CDN only, with a font that never swaps under the reader", async () => {
    const { colzes } = await setup();
    const { path } = await colzes.callTool("save_practice_exam", exam());
    const html = readFileSync(path, "utf8");
    const loaded = [...html.matchAll(/(?:<link[^>]* href="|<script[^>]* src="|url\("?)(?!data:)([^")]+)/g)].map((m) => m[1]);
    expect(loaded).toHaveLength(5); // the font (preloaded, then used), KaTeX's stylesheet and its two scripts
    for (const url of loaded) expect(url).toMatch(/^https:\/\/cdn\.jsdelivr\.net\/npm\/(@[a-z-]+\/)?[a-z-]+@\d+\.\d+\.\d+\//);
    const face = /@font-face\{[^}]*\}/.exec(html)![0];
    expect(face).toContain("font-display:optional");
    const font = /url\(([^)]+)\)/.exec(face)![1];
    expect(html).toContain(`<link rel="preload" as="font" type="font/woff2" crossorigin href="${font}">`);
    expect(html).toMatch(/--sans:"National Park",[^;]*sans-serif;/);

    const katexCss = /<link rel="stylesheet"[^>]*katex\.min\.css[^>]*>/.exec(html)?.[0];
    const katexJs = /<script[^>]*katex\.min\.js[^>]*>/.exec(html)?.[0];
    const katexAuto = /<script[^>]*contrib\/auto-render\.min\.js[^>]*>/.exec(html)?.[0];
    for (const tag of [katexCss, katexJs, katexAuto]) {
      expect(tag).toBeDefined();
      expect(tag).toMatch(/integrity="sha384-[A-Za-z0-9+/=]+"/);
      expect(tag).toContain('crossorigin="anonymous"');
    }
  });

  it("runs no script but its own", async () => {
    const { colzes } = await setup();
    const { path } = await colzes.callTool("save_practice_exam", exam());
    const html = readFileSync(path, "utf8");
    const nonce = /script-src 'nonce-([^']+)'/.exec(html)![1];
    for (const tag of html.match(/<script[^>]*>/g)!) expect(tag).toContain(`nonce="${nonce}"`);
    expect(html).not.toMatch(/ on\w+="/);

    const result = await colzes.callToolRaw("save_practice_exam", exam({
      questions: [{ html: "<p>x</p><SCRIPT>alert(1)</SCRIPT>", source_exam_ids: [OPEN_WITH_TEXT] }],
    }));
    expect(result.isError).toBe(true);
    expect(JSON.stringify(result.content)).toMatch(/Question 1 contains <script>/);
  });

  it("never overwrites an earlier Practice Exam", async () => {
    const { colzes } = await setup();
    const directory = join(useTempDir(), "new", "folder");
    const first = await colzes.callTool("save_practice_exam", exam({ directory }));
    const before = readFileSync(first.path, "utf8");
    const second = await colzes.callTool("save_practice_exam", exam({ directory, title: "Another" }));
    expect(second.path).toBe(first.path.replace(/\.html$/, "-2.html"));
    expect(readFileSync(first.path, "utf8")).toBe(before);
  });

  it("still saves when it can't open a browser, and doesn't try when told not to", async () => {
    const { colzes } = await setup();
    const result = await colzes.callTool("save_practice_exam", exam());
    expect(result.opened).toBe(false);
    expect(statSync(result.path).isFile()).toBe(true);

    let calls = 0;
    const { colzes: other } = await setup(async () => ++calls > 0);
    expect((await other.callTool("save_practice_exam", exam({ open: false }))).opened).toBe(false);
    expect(calls).toBe(0);
  });

  it("keeps the file inside the chosen folder whatever the Subject code says", async () => {
    const { colzes } = await setup();
    const directory = useTempDir();
    const { path } = await colzes.callTool("save_practice_exam", exam({ directory, subject_code: "../../x" }));
    expect(dirname(path)).toBe(directory);
  });

  it("refuses an Exam id it doesn't know, or a relative folder", async () => {
    const { colzes } = await setup();
    const unknown = await colzes.callToolRaw("save_practice_exam", exam({ questions: [{ html: "x", source_exam_ids: ["nope"] }] }));
    expect(unknown.isError).toBe(true);
    expect(JSON.stringify(unknown.content)).toMatch(/get_exam/);
    expect((await colzes.callToolRaw("save_practice_exam", exam({ directory: "here" }))).isError).toBe(true);
  });
});

describe("the system opener", () => {
  it.skipIf(process.platform === "win32")("passes the file to the launcher as one argument, without a shell, and reports its failure", async () => {
    const bin = useTempDir();
    const seen = join(bin, "seen");
    const launcher = join(bin, "xdg-open");
    const file = join(bin, "a b; touch $(x).html");
    const env = { DISPLAY: ":0", PATH: `${bin}:${process.env.PATH}` };
    const install = (code: number) => {
      writeFileSync(launcher, `#!/bin/sh\nprintf '%s|%s' "$#" "$1" > '${seen}'\nexit ${code}\n`);
      chmodSync(launcher, 0o755);
    };
    install(0);
    expect(await openWithSystem(file, env, "linux")).toBe(true);
    expect(readFileSync(seen, "utf8")).toBe(`1|${file}`);
    install(3);
    expect(await openWithSystem(file, env, "linux")).toBe(false);
  });

  it("doesn't open anything when turned off, without a display, or without a launcher", async () => {
    expect(await openWithSystem("/x.html", { COLZES_NO_OPEN: "1", DISPLAY: ":0" }, "linux")).toBe(false);
    expect(await openWithSystem("/x.html", { PATH: "" }, "linux")).toBe(false);
    const empty = mkdtempSync(join(useTempDir(), "bin-"));
    expect(await openWithSystem("/x.html", { DISPLAY: ":0", PATH: empty }, "linux")).toBe(false);
  });
});
