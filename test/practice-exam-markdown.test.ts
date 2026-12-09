import { describe, expect, it } from "vitest";
import { markdownToHtml, sanitizeHtmlFragment } from "../src/practice-exam-markdown.js";

describe("markdownToHtml", () => {
  it("renders paragraphs, headings, emphasis, inline code, links, blockquotes and hr", () => {
    const md = [
      "### Enunciat",
      "",
      "Un bloc de massa **2 kg** llisca amb *velocitat* `v_0 = 3 m/s` i ~~error~~.",
      "",
      "> Nota: vegeu [UPCommons](https://upcommons.upc.edu) i [bad](javascript:alert(1)).",
      "",
      "---",
    ].join("\n");

    const html = markdownToHtml(md);
    expect(html).toContain("<h3>Enunciat</h3>");
    expect(html).toContain("<strong>2 kg</strong>");
    expect(html).toContain("<em>velocitat</em>");
    expect(html).toContain("<code>v_0 = 3 m/s</code>");
    expect(html).toContain("<del>error</del>");
    expect(html).toContain('<blockquote><p>Nota: vegeu <a href="https://upcommons.upc.edu" target="_blank" rel="noopener">UPCommons</a> i [bad](javascript:alert(1)).</p></blockquote>');
    expect(html).toContain("<hr>");
  });

  it("renders fenced code blocks without mangling math or HTML inside", () => {
    const md = "```python\nif a < b and $x != 0:\n    print('<b>hi</b>')\n```";
    const html = markdownToHtml(md);
    expect(html).toBe(
      '<pre><code class="language-python">if a &lt; b and $x != 0:\n    print(\'&lt;b&gt;hi&lt;/b&gt;\')</code></pre>',
    );
  });

  it("renders bullet, numeric, alpha (a)/A)) and roman (i)/I)) lists including nesting", () => {
    const md = [
      "1. Primer apartat:",
      "   a) Subapartat alfa",
      "   b) Subapartat beta",
      "      i) Detall romà u",
      "      ii) Detall romà dos",
      "2. Segon apartat",
      "",
      "- Punt u",
      "- Punt dos",
      "",
      "A) Opció majúscula",
      "B) Segona opció",
    ].join("\n");

    const html = markdownToHtml(md);
    expect(html).toContain("<ol>\n<li>Primer apartat:\n<ol type=\"a\">");
    expect(html).toContain("<li>Subapartat alfa</li>");
    expect(html).toContain("<li>Subapartat beta\n<ol type=\"i\">\n<li>Detall romà u</li>\n<li>Detall romà dos</li>\n</ol></li>");
    expect(html).toContain("<li>Segon apartat</li>");
    expect(html).toContain("<ul>\n<li>Punt u</li>\n<li>Punt dos</li>\n</ul>");
    expect(html).toContain('<ol type="A">\n<li>Opció majúscula</li>\n<li>Segona opció</li>\n</ol>');
  });

  it("does not turn initials like 'A. Einstein' into an ordered list", () => {
    const html = markdownToHtml("A. Einstein va publicar la relativitat.");
    expect(html).toBe("<p>A. Einstein va publicar la relativitat.</p>");
  });

  it("renders pipe tables with alignment and inline math", () => {
    const md = [
      "| Magnitud | Valor | Unitat |",
      "| :--- | :---: | ---: |",
      "| $v_0$ | $10$ | $\\text{m/s}$ |",
      "| $a$ | $2$ | $\\text{m/s}^2$ |",
    ].join("\n");

    const html = markdownToHtml(md);
    expect(html).toContain('<table><thead><tr><th style="text-align:left">Magnitud</th><th style="text-align:center">Valor</th><th style="text-align:right">Unitat</th></tr></thead>');
    expect(html).toContain('<td style="text-align:left">$v_0$</td><td style="text-align:center">$10$</td>');
  });

  it("preserves all math delimiters without emphasis mangling and escapes raw < to \\lt ", () => {
    const md = [
      "Sigui $a_1 < b_2$ i $x<0$ amb $f_i * g_j$.",
      "",
      "$$\\int_0^1 x_k \\, dx < \\frac{1}{2}$$",
      "",
      "També \\(u_1 < v_1\\) i \\[y_1 < z_1\\].",
    ].join("\n");

    const html = markdownToHtml(md);
    expect(html).toContain("$a_1 \\lt b_2$");
    expect(html).toContain("$x\\lt 0$");
    expect(html).toContain("$f_i * g_j$");
    expect(html).not.toContain("<em>");
    expect(html).toContain("$$\\int_0^1 x_k \\, dx \\lt \\frac{1}{2}$$");
    expect(html).toContain("\\(u_1 \\lt v_1\\)");
    expect(html).toContain("\\[y_1 \\lt z_1\\]");
  });

  it("keeps currency amounts and escaped dollars as plain text", () => {
    const html = markdownToHtml("Costa $5 i $10, o \\$20 en total.");
    expect(html).toBe("<p>Costa $5 i $10, o $20 en total.</p>");
  });

  it("passes through inline and standalone <svg> diagrams intact", () => {
    const svg = '<svg viewBox="0 0 100 50"><line x1="0" y1="25" x2="100" y2="25" stroke="currentColor"/></svg>';
    const md = `Diagrama:\n\n${svg}\n\nFi.`;
    const html = markdownToHtml(md);
    expect(html).toBe(`<p>Diagrama:</p>\n${svg}\n<p>Fi.</p>`);
  });

  it("renders links with underscores, query strings, emphasis in URLs/labels, and surrounding emphasis without corruption", () => {
    expect(markdownToHtml("[Fourier](https://en.wikipedia.org/wiki/Fourier_transform_inversion)")).toBe(
      '<p><a href="https://en.wikipedia.org/wiki/Fourier_transform_inversion" target="_blank" rel="noopener">Fourier</a></p>',
    );

    expect(markdownToHtml("[Query](https://example.com/search?a=1&b=2&c_d=3)")).toBe(
      '<p><a href="https://example.com/search?a=1&amp;b=2&amp;c_d=3" target="_blank" rel="noopener">Query</a></p>',
    );

    expect(markdownToHtml("See [**bold_label**](https://example.com/foo_bar_baz?x=1&y=2) and _italic_.")).toBe(
      '<p>See <a href="https://example.com/foo_bar_baz?x=1&amp;y=2" target="_blank" rel="noopener"><strong>bold_label</strong></a> and <em>italic</em>.</p>',
    );

    expect(markdownToHtml('[Special](https://example.com/_a_/*b*/~~c~~?q="1"&r=2)')).toBe(
      '<p><a href="https://example.com/_a_/*b*/~~c~~?q=&quot;1&quot;&amp;r=2" target="_blank" rel="noopener">Special</a></p>',
    );

    expect(markdownToHtml("Unsafe [x < y](javascript:alert(1)&foo=2) stays literal.")).toBe(
      "<p>Unsafe [x &lt; y](javascript:alert(1)&amp;foo=2) stays literal.</p>",
    );
  });
});

describe("sanitizeHtmlFragment", () => {
  it("strips benign document and style wrappers with warnings", () => {
    const dirty = '<!doctype html><html><head><style>.a{color:red}</style></head><body><p>Hola</p><svg><style>.s{fill:none}</style><circle r="5"/></svg></body></html>';
    const result = sanitizeHtmlFragment(dirty);
    expect(result.forbidden).toBeUndefined();
    expect(result.html).toBe('<p>Hola</p><svg><circle r="5"/></svg>');
    expect(result.warnings.length).toBeGreaterThanOrEqual(3);
    expect(result.warnings.some((w) => w.includes("<style>"))).toBe(true);
    expect(result.warnings.some((w) => w.includes("<html>"))).toBe(true);
    expect(result.warnings.some((w) => w.includes("<body>"))).toBe(true);
  });

  it("hard-rejects dangerous elements", () => {
    for (const tag of ["script", "iframe", "object", "embed", "form", "base", "meta", "link"]) {
      const res = sanitizeHtmlFragment(`<p>ok</p><${tag.toUpperCase()} src="x">bad</${tag}>`);
      expect(res.forbidden).toBe(tag);
    }
  });

  it("returns clean fragments untouched without warnings", () => {
    const clean = "<p>Calcula \\(v_f\\).</p>";
    const res = sanitizeHtmlFragment(clean);
    expect(res).toEqual({ html: clean, warnings: [] });
  });
});
