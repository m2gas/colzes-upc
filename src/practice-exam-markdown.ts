/**
 * Zero-dependency math-aware Markdown → HTML converter and forgiving HTML
 * fragment sanitizer for Practice Exam questions and worked solutions.
 */

/** Elements hard-rejected in any Practice Exam fragment (CSP also blocks non-Colzes scripts). */
const DANGEROUS_ELEMENT = /<\s*\/?\s*(script|iframe|object|embed|form|base|meta|link)\b/i;

/** Returns the first hard-rejected element name in an HTML fragment, if any. */
export const dangerousElement = (html: string): string | undefined => DANGEROUS_ELEMENT.exec(html)?.[1]?.toLowerCase();

export interface SanitizeHtmlResult {
  html: string;
  warnings: string[];
  /** Set when the fragment contains a hard-rejected dangerous element. */
  forbidden?: string;
}

/**
 * Strips benign document/style wrappers (`<html>`, `<head>`, `<body>`, `<style>`, `<!doctype>`)
 * with warnings while hard-rejecting dangerous elements (`script`, `iframe`, `object`, `embed`,
 * `form`, `base`, `meta`, `link`).
 */
export function sanitizeHtmlFragment(html: string): SanitizeHtmlResult {
  const forbidden = dangerousElement(html);
  if (forbidden) return { html, warnings: [], forbidden };

  const warnings: string[] = [];
  let out = html;
  let strippedAny = false;

  const strip = (pattern: RegExp, warning?: string) => {
    const next = out.replace(pattern, "");
    if (next !== out) {
      out = next;
      strippedAny = true;
      if (warning && !warnings.includes(warning)) warnings.push(warning);
    }
  };

  strip(/<!doctype\b[^>]*>/gi);
  strip(/<\s*style\b[^>]*>[\s\S]*?<\/\s*style\s*>/gi, "Stripped <style> element.");
  strip(/<\s*\/?\s*style\b[^>]*>/gi, "Stripped <style> element.");
  strip(/<\s*head\b[^>]*>[\s\S]*?<\/\s*head\s*>/gi, "Stripped <head> wrapper.");
  strip(/<\s*\/?\s*head\b[^>]*>/gi, "Stripped <head> wrapper.");
  strip(/<\s*\/?\s*html\b[^>]*>/gi, "Stripped <html> wrapper.");
  strip(/<\s*\/?\s*body\b[^>]*>/gi, "Stripped <body> wrapper.");

  return { html: strippedAny ? out.trim() : out, warnings };
}

interface StashEntry {
  html: string;
  blockOnly?: boolean;
}

interface StashContext {
  open: string;
  close: string;
  entries: StashEntry[];
  blockTokens: Set<string>;
}

const escapeHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const escapeAttr = (s: string) => escapeHtml(s).replace(/"/g, "&quot;");

/**
 * Escapes raw `<` inside LaTeX math to `\lt ` before HTML escaping so `<`
 * never opens an HTML tag while remaining valid KaTeX.
 */
const escapeMathHtml = (math: string) => escapeHtml(math.replace(/< ?/g, "\\lt "));

/** True when `src[pos]` is preceded by an odd number of backslashes. */
function isEscaped(src: string, pos: number): boolean {
  let slashes = 0;
  for (let k = pos - 1; k >= 0 && src[k] === "\\"; k--) slashes++;
  return slashes % 2 === 1;
}

function pickSentinels(src: string): [string, string] {
  for (let code = 0xe000; code <= 0xe100; code += 2) {
    const open = String.fromCharCode(code);
    const close = String.fromCharCode(code + 1);
    if (!src.includes(open) && !src.includes(close)) return [open, close];
  }
  return ["\uE800", "\uE801"];
}

function addStash(ctx: StashContext, html: string, blockOnly = false): string {
  const token = `${ctx.open}${ctx.entries.length}${ctx.close}`;
  ctx.entries.push({ html, blockOnly });
  if (blockOnly) ctx.blockTokens.add(token);
  return token;
}

/** Finds the closing `</svg>` for the `<svg` starting at `start`, handling nested `<svg>`. */
function findClosingSvg(src: string, start: number): number {
  const tagRe = /<\s*(\/?)\s*svg(?=\s|>|\/)/gi;
  tagRe.lastIndex = start;
  let depth = 0;
  for (let m = tagRe.exec(src); m; m = tagRe.exec(src)) {
    const isClose = m[1] === "/";
    const gt = src.indexOf(">", m.index);
    if (gt === -1) return -1;
    if (isClose) {
      depth--;
      if (depth === 0) return gt + 1;
    } else if (src[gt - 1] !== "/") {
      depth++;
    } else if (depth === 0) {
      // Self-closing `<svg .../>`
      return gt + 1;
    }
  }
  return -1;
}

/**
 * Single-pass scanner that stashes fenced code blocks, inline code spans,
 * passthrough `<svg>...</svg>`, and math spans (`$$`, `\[`, `\(`, `$`)
 * before Markdown block/inline parsing runs.
 */
function stashProtected(src: string): { text: string; ctx: StashContext } {
  const [open, close] = pickSentinels(src);
  const ctx: StashContext = { open, close, entries: [], blockTokens: new Set() };
  let out = "";
  let i = 0;

  while (i < src.length) {
    const atLineStart = i === 0 || src[i - 1] === "\n";

    // 1. Fenced code block at start of line (``` or ~~~)
    if (atLineStart) {
      const fenceMatch = /^([ \t]*)(`{3,}|~{3,})([^\n]*)/.exec(src.slice(i));
      if (fenceMatch) {
        const indent = fenceMatch[1] ?? "";
        const fence = fenceMatch[2] ?? "";
        const info = fenceMatch[3] ?? "";
        const char = fence[0] ?? "";
        // CommonMark: backtick fence info strings cannot contain backticks (avoids swallowing inline ```code```).
        if (char === "~" || !info.includes("`")) {
          const lineEnd = src.indexOf("\n", i);
          let pos = lineEnd === -1 ? src.length : lineEnd + 1;
          const bodyLines: string[] = [];
          const closeRe = new RegExp(`^[ \\t]*${char}{${fence.length},}[ \\t]*$`);
          while (pos < src.length) {
            const nextNl = src.indexOf("\n", pos);
            const line = nextNl === -1 ? src.slice(pos) : src.slice(pos, nextNl);
            pos = nextNl === -1 ? src.length : nextNl + 1;
            if (closeRe.test(line)) break;
            bodyLines.push(stripLeadingIndent(line, indent.length));
          }
          const lang = info.trim().split(/\s+/)[0];
          const cls = lang ? ` class="language-${escapeAttr(lang)}"` : "";
          const html = `<pre><code${cls}>${escapeHtml(bodyLines.join("\n"))}</code></pre>`;
          out += `${indent}${addStash(ctx, html, true)}`;
          if (pos <= src.length && src[pos - 1] === "\n") out += "\n";
          i = pos;
          continue;
        }
      }
    }

    const ch = src[i] ?? "";

    // 2. Inline code span (`...`)
    if (ch === "`") {
      let ticks = 1;
      while (src[i + ticks] === "`") ticks++;
      const delim = "`".repeat(ticks);
      let j = i + ticks;
      let found = -1;
      while (j < src.length) {
        if (src[j] === "\n" && src[j + 1] === "\n") break;
        if (src.startsWith(delim, j) && src[j - 1] !== "`" && src[j + ticks] !== "`") {
          found = j;
          break;
        }
        j++;
      }
      if (found !== -1) {
        let content = src.slice(i + ticks, found);
        if (content.length >= 2 && content.startsWith(" ") && content.endsWith(" ") && /[^ ]/.test(content)) {
          content = content.slice(1, -1);
        }
        out += addStash(ctx, `<code>${escapeHtml(content)}</code>`);
        i = found + ticks;
        continue;
      }
      out += delim;
      i += ticks;
      continue;
    }

    // 3. Passthrough <svg>...</svg>
    if (ch === "<" && /^<svg(?=\s|>|\/)/i.test(src.slice(i))) {
      const end = findClosingSvg(src, i);
      if (end !== -1) {
        const lineStart = src.lastIndexOf("\n", i - 1) + 1;
        const nextNl = src.indexOf("\n", end);
        const lineAfter = src.slice(end, nextNl === -1 ? src.length : nextNl);
        const standalone = /^[ \t]*$/.test(src.slice(lineStart, i)) && /^[ \t]*$/.test(lineAfter);
        out += addStash(ctx, src.slice(i, end), standalone);
        i = end;
        continue;
      }
    }

    // 4. Display math $$...$$
    if (ch === "$" && src[i + 1] === "$" && !isEscaped(src, i)) {
      let j = i + 2;
      let found = -1;
      while (j < src.length - 1) {
        if (src[j] === "$" && src[j + 1] === "$" && !isEscaped(src, j)) {
          found = j;
          break;
        }
        j++;
      }
      if (found !== -1) {
        out += addStash(ctx, `$$${escapeMathHtml(src.slice(i + 2, found))}$$`);
        i = found + 2;
        continue;
      }
    }

    // 5. Display math \[...\] and inline math \(...\)
    if (ch === "\\" && !isEscaped(src, i)) {
      const next = src[i + 1];
      if (next === "[" || next === "(") {
        const closer = next === "[" ? "]" : ")";
        let j = i + 2;
        let found = -1;
        while (j < src.length - 1) {
          if (src[j] === "\\" && src[j + 1] === closer && !isEscaped(src, j)) {
            found = j;
            break;
          }
          j++;
        }
        if (found !== -1) {
          out += addStash(ctx, `\\${next}${escapeMathHtml(src.slice(i + 2, found))}\\${closer}`);
          i = found + 2;
          continue;
        }
      }
      // Escaped dollar outside math: preserve literal `$` without triggering math scanning.
      if (next === "$") {
        out += addStash(ctx, "$");
        i += 2;
        continue;
      }
    }

    // 6. Inline math $...$ (Pandoc/KaTeX boundary rules so "$5 and $10" stays prose)
    const afterOpen = src[i + 1];
    if (ch === "$" && afterOpen !== undefined && afterOpen !== "$" && !isEscaped(src, i) && !/\s/.test(afterOpen)) {
      let j = i + 1;
      let found = -1;
      while (j < src.length) {
        if (src[j] === "\n" && src[j + 1] === "\n") break;
        const prevChar = src[j - 1] ?? "";
        const nextChar = src[j + 1];
        if (
          src[j] === "$" &&
          !isEscaped(src, j) &&
          !/\s/.test(prevChar) &&
          nextChar !== "$" &&
          !(nextChar !== undefined && /\d/.test(nextChar))
        ) {
          found = j;
          break;
        }
        j++;
      }
      if (found !== -1) {
        out += addStash(ctx, `$${escapeMathHtml(src.slice(i + 1, found))}$`);
        i = found + 1;
        continue;
      }
    }

    out += ch;
    i++;
  }

  return { text: out, ctx };
}

function stripLeadingIndent(line: string, count: number): string {
  let removed = 0;
  let idx = 0;
  while (idx < line.length && removed < count) {
    if (line[idx] === " ") {
      removed++;
      idx++;
    } else if (line[idx] === "\t") {
      removed += 2;
      idx++;
    } else {
      break;
    }
  }
  return line.slice(idx);
}

function indentWidth(line: string): number {
  let width = 0;
  for (const ch of line) {
    if (ch === " ") width += 1;
    else if (ch === "\t") width += 2;
    else break;
  }
  return width;
}

const HEADING_RE = /^ {0,3}(#{1,6})[ \t]+(.+?)(?:[ \t]+#+[ \t]*)?$/;
const HR_RE = /^ {0,3}(?:(-[ \t]*){3,}|(\*[ \t]*){3,}|(_[ \t]*){3,})$/;
const BLOCKQUOTE_RE = /^ {0,3}>[ \t]?(.*)$/;

const LOWER_ROMAN = /^(i|ii|iii|iv|v|vi|vii|viii|ix|x|xi|xii)$/;
const UPPER_ROMAN = /^(I|II|III|IV|V|VI|VII|VIII|IX|X|XI|XII)$/;
const MULTI_LOWER_ROMAN = /^(ii|iii|iv|vi|vii|viii|ix|xi|xii)$/;
const MULTI_UPPER_ROMAN = /^(II|III|IV|VI|VII|VIII|IX|XI|XII)$/;

interface ListKind {
  tag: "ul" | "ol";
  olType?: "a" | "A" | "i" | "I";
  start?: number;
}

interface ListMarker {
  indent: number;
  contentIndent: number;
  kind: ListKind;
  text: string;
}

function sameListKind(a: ListKind, b: ListKind): boolean {
  return a.tag === b.tag && a.olType === b.olType;
}

function matchListMarker(line: string, activeKind?: ListKind, nextLine?: string): ListMarker | undefined {
  if (HR_RE.test(line)) return undefined;
  const indent = indentWidth(line);
  const trimmed = line.slice(line.search(/\S|$/));

  // Bullet: -, *, +
  const bullet = /^([-*+])[ \t]+(.*)$/.exec(trimmed);
  if (bullet) {
    return { indent, contentIndent: indent + 2, kind: { tag: "ul" }, text: bullet[2] ?? "" };
  }

  // Numeric ordered: 1. or 1)
  const numeric = /^(\d+)[.)][ \t]+(.*)$/.exec(trimmed);
  if (numeric) {
    const numStr = numeric[1] ?? "1";
    const start = Number(numStr);
    return {
      indent,
      contentIndent: indent + numStr.length + 2,
      kind: { tag: "ol", start: start !== 1 ? start : undefined },
      text: numeric[2] ?? "",
    };
  }

  // Alpha / Roman with `)`: a), A), i), ii), I), II)
  const paren = /^([a-zA-Z]{1,4})\)[ \t]+(.*)$/.exec(trimmed);
  if (paren) {
    const label = paren[1] ?? "";
    const text = paren[2] ?? "";
    const contentIndent = indent + label.length + 2;
    if (LOWER_ROMAN.test(label)) {
      const asAlpha = activeKind?.tag === "ol" && activeKind.olType === "a" && label.length === 1;
      return { indent, contentIndent, kind: { tag: "ol", olType: asAlpha ? "a" : "i" }, text };
    }
    if (UPPER_ROMAN.test(label)) {
      const asAlpha = activeKind?.tag === "ol" && activeKind.olType === "A" && label.length === 1;
      return { indent, contentIndent, kind: { tag: "ol", olType: asAlpha ? "A" : "I" }, text };
    }
    if (/^[a-z]$/.test(label)) {
      return { indent, contentIndent, kind: { tag: "ol", olType: "a" }, text };
    }
    if (/^[A-Z]$/.test(label)) {
      return { indent, contentIndent, kind: { tag: "ol", olType: "A" }, text };
    }
  }

  // Alpha / Roman with `.`: only when continuing an existing alpha/roman list or clearly multi-item (avoids "A. Einstein").
  const dotted = /^([a-zA-Z]{1,4})\.[ \t]+(.*)$/.exec(trimmed);
  if (dotted) {
    const label = dotted[1] ?? "";
    const text = dotted[2] ?? "";
    const contentIndent = indent + label.length + 2;
    if (MULTI_LOWER_ROMAN.test(label)) {
      return { indent, contentIndent, kind: { tag: "ol", olType: "i" }, text };
    }
    if (MULTI_UPPER_ROMAN.test(label)) {
      return { indent, contentIndent, kind: { tag: "ol", olType: "I" }, text };
    }
    if (activeKind?.tag === "ol" && activeKind.olType === "a" && /^[a-z]$/.test(label)) {
      return { indent, contentIndent, kind: { tag: "ol", olType: "a" }, text };
    }
    if (activeKind?.tag === "ol" && activeKind.olType === "A" && /^[A-Z]$/.test(label)) {
      return { indent, contentIndent, kind: { tag: "ol", olType: "A" }, text };
    }
    if (activeKind?.tag === "ol" && activeKind.olType === "i" && LOWER_ROMAN.test(label)) {
      return { indent, contentIndent, kind: { tag: "ol", olType: "i" }, text };
    }
    if (activeKind?.tag === "ol" && activeKind.olType === "I" && UPPER_ROMAN.test(label)) {
      return { indent, contentIndent, kind: { tag: "ol", olType: "I" }, text };
    }
    if (nextLine !== undefined && indentWidth(nextLine) === indent) {
      const nextTrimmed = nextLine.trim();
      if (label === "a" && /^b\.[ \t]+/.test(nextTrimmed)) {
        return { indent, contentIndent, kind: { tag: "ol", olType: "a" }, text };
      }
      if (label === "i" && /^ii\.[ \t]+/.test(nextTrimmed)) {
        return { indent, contentIndent, kind: { tag: "ol", olType: "i" }, text };
      }
    }
  }

  return undefined;
}

type CellAlign = "left" | "center" | "right" | undefined;

function splitTableRow(line: string): string[] {
  let s = line.trim();
  if (s.startsWith("|")) s = s.slice(1);
  if (s.endsWith("|") && !isEscaped(s, s.length - 1)) s = s.slice(0, -1);
  const cells: string[] = [];
  let cur = "";
  for (let i = 0; i < s.length; i++) {
    if (s[i] === "\\" && s[i + 1] === "|") {
      cur += "|";
      i++;
    } else if (s[i] === "|") {
      cells.push(cur.trim());
      cur = "";
    } else {
      cur += s[i];
    }
  }
  cells.push(cur.trim());
  return cells;
}

function parseTableSeparator(line: string): CellAlign[] | undefined {
  if (!line.includes("|") && !/^[\s:-]+$/.test(line)) return undefined;
  const cells = splitTableRow(line);
  if (cells.length === 0) return undefined;
  const aligns: CellAlign[] = [];
  for (const cell of cells) {
    if (!/^:?-{1,}:?$/.test(cell)) return undefined;
    const left = cell.startsWith(":");
    const right = cell.endsWith(":");
    aligns.push(left && right ? "center" : right ? "right" : left ? "left" : undefined);
  }
  return aligns;
}

function isTableStart(lines: string[], idx: number): CellAlign[] | undefined {
  const header = lines[idx];
  const sep = lines[idx + 1];
  if (header === undefined || sep === undefined) return undefined;
  if (!header.includes("|") && !sep.includes("|")) return undefined;
  const aligns = parseTableSeparator(sep);
  if (!aligns) return undefined;
  const headerCells = splitTableRow(header);
  if (headerCells.length !== aligns.length) return undefined;
  return aligns;
}

function isBlockStarter(lines: string[], idx: number, ctx: StashContext): boolean {
  const line = lines[idx];
  if (line === undefined || line.trim() === "") return true;
  if (ctx.blockTokens.has(line.trim())) return true;
  if (HEADING_RE.test(line) || HR_RE.test(line) || BLOCKQUOTE_RE.test(line)) return true;
  if (isTableStart(lines, idx)) return true;
  if (matchListMarker(line, undefined, lines[idx + 1])) return true;
  return false;
}

function renderBlocks(lines: string[], ctx: StashContext): string {
  const out: string[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i] ?? "";

    // Blank line
    if (line.trim() === "") {
      i++;
      continue;
    }

    // Standalone block token (fenced code or standalone <svg>)
    const trimmed = line.trim();
    if (ctx.blockTokens.has(trimmed)) {
      out.push(trimmed);
      i++;
      continue;
    }

    // Heading
    const heading = HEADING_RE.exec(line);
    if (heading) {
      const level = (heading[1] ?? "#").length;
      out.push(`<h${level}>${renderInline((heading[2] ?? "").trim())}</h${level}>`);
      i++;
      continue;
    }

    // Horizontal rule
    if (HR_RE.test(line)) {
      out.push("<hr>");
      i++;
      continue;
    }

    // Pipe table
    const tableAligns = isTableStart(lines, i);
    if (tableAligns) {
      const headers = splitTableRow(line);
      i += 2;
      const bodyRows: string[][] = [];
      while (i < lines.length) {
        const rowLine = lines[i] ?? "";
        if (rowLine.trim() === "" || !rowLine.includes("|") || HEADING_RE.test(rowLine) || ctx.blockTokens.has(rowLine.trim())) {
          break;
        }
        bodyRows.push(splitTableRow(rowLine));
        i++;
      }
      const alignAttr = (idx: number) => (tableAligns[idx] ? ` style="text-align:${tableAligns[idx]}"` : "");
      const thead = `<thead><tr>${headers.map((c, idx) => `<th${alignAttr(idx)}>${renderInline(c)}</th>`).join("")}</tr></thead>`;
      const tbody =
        bodyRows.length > 0
          ? `<tbody>${bodyRows
              .map(
                (row) =>
                  `<tr>${tableAligns.map((_, idx) => `<td${alignAttr(idx)}>${renderInline(row[idx] ?? "")}</td>`).join("")}</tr>`,
              )
              .join("")}</tbody>`
          : "";
      out.push(`<table>${thead}${tbody}</table>`);
      continue;
    }

    // Blockquote
    if (BLOCKQUOTE_RE.test(line)) {
      const quoteLines: string[] = [];
      while (i < lines.length) {
        const m = BLOCKQUOTE_RE.exec(lines[i] ?? "");
        if (!m) break;
        quoteLines.push(m[1] ?? "");
        i++;
      }
      out.push(`<blockquote>${renderBlocks(quoteLines, ctx)}</blockquote>`);
      continue;
    }

    // List
    const listStart = matchListMarker(line, undefined, lines[i + 1]);
    if (listStart) {
      const { html, nextIndex } = parseList(lines, i, listStart, ctx);
      out.push(html);
      i = nextIndex;
      continue;
    }

    // Paragraph
    const para: string[] = [line.trim()];
    i++;
    while (i < lines.length && !isBlockStarter(lines, i, ctx)) {
      para.push((lines[i] ?? "").trim());
      i++;
    }
    out.push(`<p>${renderInline(para.join("\n"))}</p>`);
  }

  return out.join("\n");
}

function parseList(
  lines: string[],
  startIdx: number,
  firstMarker: ListMarker,
  ctx: StashContext,
): { html: string; nextIndex: number } {
  const baseIndent = firstMarker.indent;
  const kind = firstMarker.kind;
  const items: string[] = [];
  let i = startIdx;

  while (i < lines.length) {
    const line = lines[i] ?? "";
    const marker = i === startIdx ? firstMarker : matchListMarker(line, kind, lines[i + 1]);
    if (!marker || marker.indent !== baseIndent || !sameListKind(marker.kind, kind)) break;

    const itemLines: string[] = [marker.text];
    const minSubIndent = Math.max(baseIndent + 1, Math.min(marker.contentIndent, baseIndent + 2));
    i++;

    while (i < lines.length) {
      const cur = lines[i] ?? "";
      if (cur.trim() === "") {
        // Look ahead past blank lines to see if the list item or list continues.
        let look = i + 1;
        while (look < lines.length && (lines[look] ?? "").trim() === "") look++;
        const lookLine = lines[look];
        if (lookLine === undefined) {
          i = look;
          break;
        }
        const nextInd = indentWidth(lookLine);
        if (nextInd >= minSubIndent) {
          itemLines.push("");
          i++;
          continue;
        }
        // Blank line before next sibling item at baseIndent: let outer loop pick up the next item.
        const nextMarker = matchListMarker(lookLine, kind, lines[look + 1]);
        if (nextMarker && nextMarker.indent === baseIndent && sameListKind(nextMarker.kind, kind)) {
          i = look;
          break;
        }
        // Otherwise list ends.
        i = look;
        break;
      }

      const ind = indentWidth(cur);
      if (ind >= minSubIndent) {
        itemLines.push(stripLeadingIndent(cur, Math.min(ind, marker.contentIndent)));
        i++;
        continue;
      }

      // Same or lesser indent: check if it's another list item or block starter
      if (ind <= baseIndent && isBlockStarter(lines, i, ctx)) break;

      // Lazy continuation line belonging to this item
      itemLines.push(cur.trim());
      i++;
    }

    items.push(`<li>${renderListItem(itemLines, ctx)}</li>`);
  }

  const attrs =
    kind.tag === "ol"
      ? `${kind.olType ? ` type="${kind.olType}"` : ""}${kind.start ? ` start="${kind.start}"` : ""}`
      : "";
  return { html: `<${kind.tag}${attrs}>\n${items.join("\n")}\n</${kind.tag}>`, nextIndex: i };
}

function renderListItem(itemLines: string[], ctx: StashContext): string {
  // Trim trailing blank lines
  while (itemLines.length > 0 && (itemLines[itemLines.length - 1] ?? "").trim() === "") itemLines.pop();
  const firstLine = itemLines[0];
  if (firstLine === undefined) return "";

  const hasSubBlock =
    itemLines.some((l) => l.trim() === "") ||
    itemLines.slice(1).some((_, idx) => isBlockStarter(itemLines, idx + 1, ctx)) ||
    ctx.blockTokens.has(firstLine.trim());

  if (!hasSubBlock) {
    return renderInline(itemLines.join("\n"));
  }

  // Split leading inline lines before the first sub-block so simple items with nested lists stay compact (`<li>Text\n<ol>...</ol></li>`).
  let split = 0;
  while (
    split < itemLines.length &&
    (itemLines[split] ?? "").trim() !== "" &&
    (split === 0 ? !ctx.blockTokens.has(firstLine.trim()) : !isBlockStarter(itemLines, split, ctx))
  ) {
    split++;
  }
  const hasBlankBeforeSub = split < itemLines.length && (itemLines[split] ?? "").trim() === "";
  if (split > 0 && !hasBlankBeforeSub && split < itemLines.length) {
    const lead = renderInline(itemLines.slice(0, split).join("\n"));
    const rest = renderBlocks(itemLines.slice(split), ctx);
    return rest ? `${lead}\n${rest}` : lead;
  }

  return renderBlocks(itemLines, ctx);
}

const SAFE_LINK_PROTOCOL = /^(?:https?:\/\/|mailto:)/i;

function renderInline(text: string): string {
  const links: string[] = [];
  let sentinels: [string, string] | undefined;

  // Links [label](url) — allow only safe protocols; stash anchors before escaping and emphasis
  // so URLs are escaped once (never &amp;amp;) and URLs/attributes are never touched by emphasis.
  let out = text.replace(/\[([^\[\]\n]+)\]\(([^()\s]+)\)/g, (full, label: string, url: string) => {
    if (!SAFE_LINK_PROTOCOL.test(url)) return full;
    sentinels ??= pickSentinels(text);
    const token = `${sentinels[0]}${links.length}${sentinels[1]}`;
    links.push(`<a href="${escapeAttr(url)}" target="_blank" rel="noopener">${renderEmphasis(escapeHtml(label))}</a>`);
    return token;
  });

  out = escapeHtml(out);
  out = renderEmphasis(out);

  // Hard line breaks (two trailing spaces before newline)
  out = out.replace(/  \n/g, "<br>\n");

  if (sentinels && links.length > 0) {
    const [open, close] = sentinels;
    const re = new RegExp(`${open}(\\d+)${close}`, "g");
    out = out.replace(re, (full, idx) => links[Number(idx)] ?? full);
  }

  return out;
}

function renderEmphasis(text: string): string {
  let out = text;
  // Bold + italic
  out = out.replace(/\*\*\*(?!\s)([^*\n]+?)(?<!\s)\*\*\*/g, "<strong><em>$1</em></strong>");
  // Bold
  out = out.replace(/\*\*(?!\s)([^\n]+?)(?<!\s)\*\*/g, "<strong>$1</strong>");
  out = out.replace(/(?<![\p{L}\p{N}_])__(?!\s)([^\n]+?)(?<!\s)__(?![\p{L}\p{N}_])/gu, "<strong>$1</strong>");
  // Italic
  out = out.replace(/\*(?!\s)([^*\n]+?)(?<!\s)\*/g, "<em>$1</em>");
  out = out.replace(/(?<![\p{L}\p{N}_])_(?!\s)([^_\n]+?)(?<!\s)_(?![\p{L}\p{N}_])/gu, "<em>$1</em>");
  // Strikethrough
  out = out.replace(/~~(?!\s)([^~\n]+?)(?<!\s)~~/g, "<del>$1</del>");
  return out;
}

function restoreStash(html: string, ctx: StashContext): string {
  if (ctx.entries.length === 0) return html;
  const re = new RegExp(`${ctx.open}(\\d+)${ctx.close}`, "g");
  return html.replace(re, (full, idx) => ctx.entries[Number(idx)]?.html ?? full);
}

/**
 * Converts Practice Exam Markdown to an HTML fragment, preserving math spans
 * (`$$...$$`, `$...$`, `\[...\]`, `\(...\)`) with raw `<` escaped to `\lt `,
 * fenced/inline code, ordered/alpha/roman/bullet lists, pipe tables, headings,
 * paragraphs, emphasis, and passthrough `<svg>...</svg>`.
 */
export function markdownToHtml(markdown: string): string {
  const normalized = markdown.replace(/\r\n?/g, "\n");
  if (normalized.trim() === "") return "";
  const { text, ctx } = stashProtected(normalized);
  const rendered = renderBlocks(text.split("\n"), ctx);
  return restoreStash(rendered, ctx);
}
