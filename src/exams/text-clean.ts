/**
 * Pure Exam text cleaner and scanned-cover detector.
 *
 * Raw extracted text stays untouched in SQLite so search indexing and future
 * parser improvements always see the original bytes; callers apply
 * `cleanExamText` on read to strip UPCommons copyright cover sheets, repeated
 * page headers/footers, fill-in noise, and duplicate permutations/translations.
 */

export const DEFAULT_MAX_CLEAN_CHARS = 14_000;

export interface CleanExamTextOptions {
  /** Preferred ISO 639-2/1 language code (`cat`, `spa`, `eng`, `ca`, `es`, `en`) when trimming bilingual duplicates. */
  language?: string;
  /** Soft character cap on the cleaned output. Default `14000`; `0` disables truncation. */
  maxChars?: number;
}

export interface CleanedExamText {
  text: string;
  truncated: boolean;
  is_scanned: boolean;
}

type Lang = "cat" | "spa" | "eng";

/** Minimum remaining real characters after stripping a UPCommons cover sheet to count as real Exam text. */
const MIN_REAL_CHARS_AFTER_COVER = 80;

/** Strong indicators that a UPCommons copyright / repository cover block is present. */
const STRONG_COVER_MARKER =
  /\bupcommons\b|tots els drets reservats|todos los derechos reservados|all rights reserved|descarregat\s+(?:per|el)\b|descargado\s+(?:por|el)\b|downloaded\s+(?:by|on)\b|acces\s+restringit\s+a\s+la\s+comunitat|acceso\s+restringido\s+a\s+la\s+comunidad|restricted\s+access\s+to\s+the\s+upc|diposit\s+digital\s+de\s+la\s+upc|portal\s+del?\s+coneixement\s+obert|portal\s+del\s+conocimiento\s+abierto|upcommons\.upc\.edu|hdl\.handle\.net\/2117\/|servei\s+de\s+biblioteques|servicio\s+de\s+bibliotecas|bibliotecnica/i;

/** Supporting cover-sheet lines/clauses stripped only when a strong cover marker is present. */
const SUPPORT_COVER_LINE =
  /universitat\s+politecnica\s+de\s+catalunya|\bbarcelonatech\b|^\s*upc\s*$|drets\s+d['’]?autor|derechos\s+de\s+autor|\bcopyright\b|©|(?:aquest\s+document|este\s+documento|this\s+document|aquesta\s+obra|esta\s+obra|this\s+work|aquest\s+examen|este\s+examen|this\s+exam)\b.*(?:llicencia|licencia|licen[cs]e|protegi|accessible|accesible|upcommons|comunitat|comunidad|community|reproduccio|reproduccion|reproduction|drets|derechos|rights|descarreg|descarg|download|us\s+personal|uso\s+personal|personal\s+use|docent|docente|investigador|research|restringi|restricted)|no\s+es\s+permet|queda\s+prohibid|prohibida\s+la\s+(?:seva\s+|su\s+)?reproduccio|sense\s+(?:l['’]?)?autoritzacio|sin\s+(?:la\s+)?autorizacion|without\s+(?:prior\s+|express\s+)?permission|sense\s+anim\s+de\s+lucre|sin\s+animo\s+de\s+lucro|non-?commercial|creative\s+commons|creativecommons\.org|\bcc\s+by(?:-nc)?(?:-nd|-sa)?\b|propietat\s+intel|propiedad\s+intel|intellectual\s+property|nomes\s+es\s+permet|solo\s+se\s+permite|only\s+permitted|for\s+personal,?\s+teaching|dins\s+la\s+comunitat\s+upc|en\s+la\s+comunidad\s+upc|within\s+the\s+upc\s+community|comunicacio\s+publica|comunicacion\s+publica|public\s+communication|titulars\s+dels\s+drets|titulares\s+de\s+los\s+derechos|rights\s+holders|biblioteques,\s+publicacions|bibliotecas,\s+publicaciones|escola\s+tecnica\s+superior|facultat\s+d['’]?informatica|^\s*https?:\/\/\S+\s*$|^\s*[\w.+-]+@(?:estudiantat\.)?upc\.edu\s*$|^\s*(?:titol|titulo|title|autor|autors|author|authors|data|fecha|date|url|uri|handle|col[·.]?leccio|coleccion|collection|citat\s+com|citado\s+como|cited\s+as|tipus|tipo|type|idioma|language|drets|derechos|rights)\s*:/i;

/** Inline UPCommons download/URL stamp that can appear at the end of a real Exam line. */
const INLINE_COVER_STAMP =
  /(?:\s*[-–—|·]\s*)?(?:descarregat\s+(?:per|el)\b|descargado\s+(?:por|el)\b|downloaded\s+(?:by|on)\b)[^\n]*|https?:\/\/(?:upcommons\.upc\.edu|hdl\.handle\.net\/2117)\/\S*/gi;

/** Exam-body markers that must never be swallowed as a cover-sheet paragraph. */
const EXAM_BODY_START =
  /(?:^|\n)\s*(?:(?:problema|problem|pregunta|exercici|ejercicio|exercise|questio|cuestion|question)s?\s*(?:\d|[ivx]+\b|[.:)])|\d{1,2}\s*[.)]\s+\S)/i;

const EXPLICIT_PAGE_NUMBER =
  /^(?:(?:p[àaá]g(?:ina)?\.?|page|p\.)\s*\d{1,3}(?:\s*(?:\/|de|of)\s*\d{1,3})?|[-–—]\s*\d{1,3}\s*[-–—]|\d{1,3}\s*(?:\/|de|of)\s*\d{1,3})$/i;

const DECORATIVE_RULE = /^(?:[-–—_=*·•.~+|\\/]\s*){3,}$/;

const HEADER_PAGE_FRAGMENT =
  /\b(?:p[àaá]g(?:ina)?\.?|page|p\.)\s*\d{1,3}(?:\s*(?:\/|de|of)\s*\d{1,3})?\b|\b\d{1,3}\s*(?:\/|de|of)\s*\d{1,3}\b|(?:^|\s)[-–—]\s*\d{1,3}\s*[-–—](?=$|\s)/gi;

/**
 * True when `text` is empty or contains only UPCommons copyright/download cover
 * boilerplate (leaving fewer than 80 real characters once stripped).
 */
export function isCoverOnlyText(text: string): boolean {
  const normalized = normalizeBasic(text);
  if (!normalized.trim()) return true;
  const { stripped, hadCover } = stripUpcommonsCover(normalized);
  if (!hadCover) return false;
  return realCharCount(stripped) < MIN_REAL_CHARS_AFTER_COVER;
}

/**
 * Cleans raw Exam text for agent consumption without modifying stored raw text.
 */
export function cleanExamText(text: string, options: CleanExamTextOptions = {}): CleanedExamText {
  const maxChars = options.maxChars ?? DEFAULT_MAX_CLEAN_CHARS;
  const normalized = normalizeBasic(text);

  if (!normalized.trim()) {
    return { text: "", truncated: false, is_scanned: true };
  }

  const { stripped: withoutCover, hadCover } = stripUpcommonsCover(normalized);
  const isScanned = hadCover && realCharCount(withoutCover) < MIN_REAL_CHARS_AFTER_COVER;

  // Replace any remaining form feeds with paragraph breaks after page-aware cover stripping.
  let cleaned = withoutCover.replace(/\f+/g, "\n\n");
  cleaned = stripNoiseLinesAndInlineArtifacts(cleaned);
  cleaned = removeRepeatedHeaders(cleaned);
  cleaned = trimExtraPermutations(cleaned);
  cleaned = trimBilingualDuplicate(cleaned, options.language);
  cleaned = collapseBlankLines(cleaned);

  if (!cleaned) {
    return { text: "", truncated: false, is_scanned: true };
  }

  if (maxChars > 0 && cleaned.length > maxChars) {
    const sliced = softTruncate(cleaned, maxChars);
    return { text: sliced, truncated: true, is_scanned: isScanned };
  }

  return { text: cleaned, truncated: false, is_scanned: isScanned };
}

function normalizeBasic(text: string): string {
  return text
    .replace(/\r\n?/g, "\n")
    .replace(/\u00a0/g, " ")
    .replace(/[\u00ad\u200b\ufeff]/g, "");
}

function fold(text: string): string {
  return text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}

function realCharCount(text: string): number {
  const lines = text
    .replace(/\f+/g, "\n")
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l && !EXPLICIT_PAGE_NUMBER.test(l) && !DECORATIVE_RULE.test(l) && !/^\d{1,3}$/.test(l));
  return lines.join(" ").replace(/\s+/g, " ").trim().length;
}

function isCoverSegment(segment: string): boolean {
  const f = fold(segment.trim());
  if (!f) return true;
  if (EXAM_BODY_START.test(f)) return false;
  return STRONG_COVER_MARKER.test(f) || SUPPORT_COVER_LINE.test(f);
}

/**
 * Strips UPCommons cover clauses from a line or single-line unpdf page.
 * Splitting on sentence boundaries protects real Exam prose that merely has a
 * trailing "Descarregat per ... upcommons.upc.edu" footer on the same line.
 */
function stripCoverClausesFromLine(line: string): string {
  const trimmed = line.trim();
  if (!trimmed) return "";
  const sentences = trimmed.split(/(?<=[.!?])\s+|\s{2,}/);
  if (sentences.length === 1) {
    if (isCoverSegment(trimmed)) {
      // A single long sentence could still be real prose with an inline stamp at the end.
      const withoutStamp = trimmed.replace(INLINE_COVER_STAMP, "").trim();
      if (withoutStamp !== trimmed && !isCoverSegment(withoutStamp) && withoutStamp.length >= MIN_REAL_CHARS_AFTER_COVER) {
        return withoutStamp;
      }
      return "";
    }
    return trimmed;
  }
  const kept = sentences
    .filter((s) => !isCoverSegment(s))
    .map((s) => s.replace(INLINE_COVER_STAMP, "").trim())
    .filter(Boolean);
  return kept.join(" ");
}

function isCoverParagraph(paragraph: string): boolean {
  const trimmed = paragraph.trim();
  if (!trimmed) return true;
  const f = fold(trimmed);
  if (EXAM_BODY_START.test(f)) return false;

  const lines = trimmed.split("\n").filter((l) => l.trim());
  const remainder = lines.map(stripCoverClausesFromLine).filter(Boolean).join("\n");
  if (remainder.length === 0) return true;

  // Multi-line cover block (e.g. cover title + metadata + legal notice): must actually have a cover marker
  // and leave fewer than 80 non-boilerplate characters.
  const joined = f.replace(/\s+/g, " ");
  if (STRONG_COVER_MARKER.test(joined) && realCharCount(remainder) < MIN_REAL_CHARS_AFTER_COVER) {
    return true;
  }
  return false;
}

function stripLeadingCoverLines(paragraph: string): string {
  const lines = paragraph.split("\n");
  // Find the furthest cover line in the leading cover zone, allowing at most 2
  // wrapped continuation lines between two cover lines (never crossing an exam body start).
  let cutEnd = 0;
  let lastCover = -1;
  let nonCoverStreak = 0;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (!line.trim()) continue;
    const f = fold(line.trim());
    if (EXAM_BODY_START.test(f)) break;
    if (stripCoverClausesFromLine(line) === "") {
      lastCover = i;
      cutEnd = i + 1;
      nonCoverStreak = 0;
    } else if (lastCover >= 0 && nonCoverStreak < 2) {
      nonCoverStreak++;
    } else {
      break;
    }
  }
  if (cutEnd === 0) return paragraph;
  return lines.slice(cutEnd).join("\n");
}

function stripUpcommonsCover(text: string): { stripped: string; hadCover: boolean } {
  const foldedAll = fold(text);
  if (!STRONG_COVER_MARKER.test(foldedAll)) {
    return { stripped: text, hadCover: false };
  }

  // 1. If form feeds separate pages, drop leading/trailing cover-only pages cleanly.
  let working = text;
  if (working.includes("\f")) {
    const pages = working.split("\f");
    while (pages.length > 0 && isCoverPage(pages[0]!)) pages.shift();
    while (pages.length > 0 && isCoverPage(pages[pages.length - 1]!)) pages.pop();
    working = pages.join("\n\n");
  }

  // 2. Strip cover paragraphs/blocks at the start and end (handles extractPdfText's `\n\n` joins).
  const paragraphs = working.split(/\n[ \t]*\n/);

  let start = 0;
  while (start < paragraphs.length) {
    const para = paragraphs[start]!;
    if (!para.trim() || isCoverParagraph(para)) {
      start++;
      continue;
    }
    // Mixed paragraph with no blank line between cover and exam start.
    const trimmedLeading = stripLeadingCoverLines(para);
    if (trimmedLeading !== para) {
      paragraphs[start] = trimmedLeading;
      if (!trimmedLeading.trim()) {
        start++;
        continue;
      }
    }
    break;
  }

  let end = paragraphs.length;
  while (end > start) {
    const para = paragraphs[end - 1]!;
    if (!para.trim() || isCoverParagraph(para)) {
      end--;
      continue;
    }
    break;
  }

  // 3. Also strip standalone UPCommons footer stamps or inline download stamps from remaining paragraphs.
  const kept = paragraphs
    .slice(start, end)
    .map((p) =>
      p
        .split("\n")
        .map((line) => {
          const f = fold(line.trim());
          if (!f || !STRONG_COVER_MARKER.test(f)) return line;
          return stripCoverClausesFromLine(line);
        })
        .filter((line, idx, arr) => line.length > 0 || (idx > 0 && idx < arr.length - 1))
        .join("\n"),
    )
    .filter((p) => p.trim().length > 0);

  return { stripped: kept.join("\n\n"), hadCover: true };
}

function isCoverPage(page: string): boolean {
  const f = fold(page);
  if (!STRONG_COVER_MARKER.test(f)) return false;
  if (EXAM_BODY_START.test(f)) return false;
  const remaining = page
    .split(/\n[ \t]*\n/)
    .filter((p) => !isCoverParagraph(p))
    .map((p) => p.split("\n").map(stripCoverClausesFromLine).filter(Boolean).join("\n"))
    .join("\n");
  return realCharCount(remaining) < MIN_REAL_CHARS_AFTER_COVER;
}

function stripNoiseLinesAndInlineArtifacts(text: string): string {
  const rawLines = text.split("\n");
  const cleanedLines = rawLines.map((raw) => {
    let line = raw
      // Dot leaders: 4+ consecutive dots, 4+ spaced dots, repeated ellipses/middle dots
      .replace(/\.{4,}/g, " ")
      .replace(/(?:^|\s)(?:\.\s+){3,}\.?/g, " ")
      .replace(/…{2,}/g, " ")
      .replace(/·{4,}/g, " ")
      // Fill-in blank underscores (4+ underscores; leaves identifiers like foo_bar or __init__)
      .replace(/_{4,}/g, " ")
      .replace(/[ \t]+/g, " ")
      .trim();
    if (DECORATIVE_RULE.test(line)) line = "";
    return line;
  });

  const isNumericLine = (line: string | undefined): boolean =>
    line !== undefined && /^[+-]?\d+(?:[.,]\d+)?$/.test(line);

  const out: string[] = [];
  for (let i = 0; i < cleanedLines.length; i++) {
    const line = cleanedLines[i]!;
    if (!line) {
      out.push("");
      continue;
    }
    if (EXPLICIT_PAGE_NUMBER.test(line)) continue;
    // Bare 1-3 digit page number: strip only when not adjacent to another numeric line (preserves tables/matrices).
    if (/^\d{1,3}$/.test(line)) {
      const prev = cleanedLines[i - 1];
      const next = cleanedLines[i + 1];
      if (!isNumericLine(prev) && !isNumericLine(next)) continue;
    }
    out.push(line);
  }
  return out.join("\n");
}

function headerKey(line: string): string {
  return line.trim().replace(HEADER_PAGE_FRAGMENT, " ").replace(/\s+/g, " ").trim().toLowerCase();
}

const MAX_REPEATED_HEADER_CHARS = 180;

/** Removes repeated page headers/footers (lines 12..180 chars repeating >= 3x), keeping the first occurrence. */
function removeRepeatedHeaders(text: string): string {
  const lines = text.split("\n");
  const counts = new Map<string, number>();
  for (const line of lines) {
    if (!line.trim()) continue;
    const key = headerKey(line);
    if (key.length >= 12 && key.length <= MAX_REPEATED_HEADER_CHARS) counts.set(key, (counts.get(key) ?? 0) + 1);
  }

  const seen = new Set<string>();
  const out: string[] = [];
  for (const line of lines) {
    if (!line.trim()) {
      out.push("");
      continue;
    }
    const key = headerKey(line);
    if (key.length >= 12 && key.length <= MAX_REPEATED_HEADER_CHARS && (counts.get(key) ?? 0) >= 3) {
      if (seen.has(key)) continue;
      seen.add(key);
    }
    out.push(line);
  }
  return out.join("\n");
}

interface PermutationMarker {
  family: string;
  label: string;
  lineIndex: number;
  charOffset: number;
}

const PROSE_ARTICLE_BEFORE = /(?:^|\s)(?:el|la|els|les|un|una|del|dels|al|als|the|a|an|of|for|in|en|de|por|per|amb|con|with)\s*$/i;
const STRONG_PERM_RE = /(?:^|[\s\-–—:,|(·/])(permutaci[oó]n?|permutation)\s*[:#\-–]?\s*([1-9]\d?|[A-H])(?=$|[\s\-–—:,|).·/])/i;
const GENERIC_PERM_RE =
  /(?:^|[\s\-–—:,|(·/])(model(?:o)?|versi[oó]n?|version|tipus|tipo|variant(?:e)?)\s*[:#\-–]?\s*([1-9]\d?|[A-H])(?=$|[\s\-–—:,|).·/])/i;

function matchPermutationHeader(line: string, lineIndex: number, charOffset: number): PermutationMarker | null {
  const trimmed = line.trim();
  if (!trimmed || trimmed.length > 140) return null;

  const strong = trimmed.match(STRONG_PERM_RE);
  if (strong) {
    const before = trimmed.slice(0, strong.index ?? 0);
    if (!PROSE_ARTICLE_BEFORE.test(before)) {
      return { family: "permutacio", label: strong[2]!.toUpperCase(), lineIndex, charOffset };
    }
  }

  if (trimmed.length > 120) return null;
  const generic = trimmed.match(GENERIC_PERM_RE);
  if (!generic) return null;

  const matchStart = generic.index ?? 0;
  const matchEnd = matchStart + generic[0].length;
  const before = trimmed.slice(0, matchStart);
  const after = trimmed.slice(matchEnd).trim();
  if (PROSE_ARTICLE_BEFORE.test(before)) return null;
  // Require header-like placement: near start of line (with short remainder) or at end of header line.
  const atStart = before.replace(/^[-–—•*[(\s]+/, "").length === 0 && after.length <= 60;
  const atEnd = after.replace(/^[)\]\s.\-–—]+/, "").length === 0;
  if (!atStart && !atEnd) return null;

  const rawFamily = fold(generic[1]!);
  const family = rawFamily.startsWith("model")
    ? "model"
    : rawFamily.startsWith("versio")
      ? "versio"
      : rawFamily.startsWith("tip")
        ? "tipus"
        : "variant";
  return { family, label: generic[2]!.toUpperCase(), lineIndex, charOffset };
}

/** Trims second and subsequent copies in multi-permutation / multi-model Exam bundles. */
function trimExtraPermutations(text: string): string {
  const lines = text.split("\n");
  let first: PermutationMarker | null = null;
  let offset = 0;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const marker = matchPermutationHeader(line, i, offset);
    if (marker) {
      if (!first) {
        first = marker;
      } else if (marker.family === first.family && marker.label !== first.label && offset - first.charOffset >= 250) {
        let cutLine = i;
        // If the 1-2 lines immediately before the 2nd permutation repeat the exam's top header, drop them too.
        const firstNonEmpty = lines.find((l) => l.trim())?.trim().toLowerCase();
        if (firstNonEmpty && firstNonEmpty.length >= 10) {
          for (let back = 1; back <= 2 && cutLine - back > first.lineIndex; back++) {
            const prev = lines[cutLine - back]!.trim().toLowerCase();
            if (prev === firstNonEmpty) {
              cutLine -= back;
              break;
            }
          }
        }
        return lines.slice(0, cutLine).join("\n").trimEnd();
      }
    }
    offset += line.length + 1;
  }
  return text;
}

function normalizeLanguage(language?: string): Lang | undefined {
  if (!language) return undefined;
  const f = fold(language.trim());
  if (f === "cat" || f === "ca" || f.startsWith("catal")) return "cat";
  if (f === "spa" || f === "es" || f === "esp" || f === "cas" || f.startsWith("castell") || f.startsWith("espan") || f.startsWith("span")) {
    return "spa";
  }
  if (f === "eng" || f === "en" || f.startsWith("angl") || f.startsWith("engl") || f.startsWith("ingl")) return "eng";
  return undefined;
}

function matchExplicitLangBanner(line: string): Lang | null {
  const trimmed = line.trim();
  if (!trimmed || trimmed.length > 80) return null;
  const f = fold(trimmed).replace(/^[-–—=*[(•\s]+|[-–—=*\]):•\s]+$/g, "");
  if (/^(?:versio\s+(?:en\s+)?catalan?a?|enunciats?\s+en\s+catala|catala|cat)$/.test(f)) return "cat";
  if (/^(?:version?\s+(?:en\s+)?(?:castellano|castellana|espanol)|enunciados?\s+en\s+(?:castellano|espanol)|castellano|espanol|esp|spa)$/.test(f)) {
    return "spa";
  }
  if (/^(?:english\s+version|version\s+in\s+english|english|eng)$/.test(f)) return "eng";
  return null;
}

const SOLUTIONS_HEADING = /\b(?:solucio\w*|solucion\w*|solution\w*|resolucio\w*|resolucion\w*|pauta\w*|correccio\w*)\b/i;
const PROBLEM_ONE_LINE =
  /^(?:problema|problem|exercici|ejercicio|exercise|pregunta|question|questio|cuestion)\s*1(?:\s*[.):\-–—]|\s|$)(?!\.\d)/i;

const LANG_WORDS: Record<Lang, Set<string>> = {
  cat: new Set([
    "amb", "dels", "els", "les", "per", "aquest", "aquesta", "aquests", "aquestes",
    "calculeu", "determineu", "trobeu", "demostreu", "indiqueu", "justifiqueu",
    "exercici", "questio", "enunciat", "puntuacio", "solucio", "es", "son", "tambe",
    "mes", "seva", "seu", "d", "l", "on", "com", "quin", "quina", "quan", "donat", "donada",
  ]),
  spa: new Set([
    "con", "los", "las", "del", "para", "este", "esta", "estos", "estas",
    "calcule", "calculad", "determine", "determinad", "encuentre", "demuestre", "indique", "justifique",
    "ejercicio", "cuestion", "enunciado", "puntuacion", "solucion", "son", "hay", "segun",
    "tambien", "mas", "su", "sus", "donde", "como", "cual", "cuando", "dado", "dada", "pero", "entre",
  ]),
  eng: new Set([
    "the", "and", "with", "from", "that", "this", "these", "those",
    "find", "calculate", "determine", "compute", "show", "prove", "explain", "given",
    "problem", "question", "exercise", "points", "marks", "what", "which", "where",
    "when", "are", "is", "for", "of", "in", "to", "by", "using",
  ]),
};

/** High-precision stopword detector; returns null unless one language clearly dominates. */
function detectLanguage(chunk: string): Lang | null {
  const scores: Record<Lang, number> = { cat: 0, spa: 0, eng: 0 };
  const tokens = fold(chunk).split(/[^\p{L}]+/u).filter(Boolean);
  for (const tok of tokens) {
    if (LANG_WORDS.cat.has(tok)) scores.cat++;
    if (LANG_WORDS.spa.has(tok)) scores.spa++;
    if (LANG_WORDS.eng.has(tok)) scores.eng++;
  }
  const ranked = (Object.entries(scores) as [Lang, number][]).sort((a, b) => b[1] - a[1]);
  const [bestLang, bestScore] = ranked[0]!;
  const secondScore = ranked[1]![1];
  if (bestScore < 4 || bestScore - secondScore < 2) return null;
  return bestLang;
}

function trimBilingualDuplicate(text: string, preferredLanguage?: string): string {
  const preferred = normalizeLanguage(preferredLanguage);
  const lines = text.split("\n");

  // Strategy A: Explicit language banners ("CATALÀ" / "CASTELLANO" / "ENGLISH").
  const banners: { lang: Lang; lineIndex: number }[] = [];
  for (let i = 0; i < lines.length; i++) {
    const lang = matchExplicitLangBanner(lines[i]!);
    if (lang) banners.push({ lang, lineIndex: i });
  }
  const distinctLangs = new Set(banners.map((b) => b.lang));
  if (distinctLangs.size >= 2) {
    const sections = banners.map((b, idx) => {
      const endLine = idx + 1 < banners.length ? banners[idx + 1]!.lineIndex : lines.length;
      const body = lines.slice(b.lineIndex, endLine).join("\n").trim();
      return { lang: b.lang, body };
    });
    if (sections.filter((s) => s.body.length >= 200).length >= 2) {
      const preamble = lines.slice(0, banners[0]!.lineIndex).join("\n").trim();
      const chosen = (preferred ? sections.find((s) => s.lang === preferred) : undefined) ?? sections[0]!;
      return preamble && preamble.length <= 300 ? `${preamble}\n\n${chosen.body}` : chosen.body;
    }
  }

  // Strategy B: Implicit bilingual duplicate where Problem 1 restarts in a different language.
  if (text.length < 400) return text;
  const problemOneLines: number[] = [];
  for (let i = 0; i < lines.length; i++) {
    const f = fold(lines[i]!.trim());
    if (PROBLEM_ONE_LINE.test(f)) problemOneLines.push(i);
  }
  if (problemOneLines.length < 2) return text;

  const firstP1 = problemOneLines[0]!;
  for (let k = 1; k < problemOneLines.length; k++) {
    const secondP1 = problemOneLines[k]!;
    // Never mistake a Solutions section for a bilingual duplicate.
    const contextBefore = lines.slice(Math.max(firstP1 + 1, secondP1 - 5), secondP1 + 1).join("\n");
    if (SOLUTIONS_HEADING.test(fold(contextBefore))) continue;

    // Back up over a short repeated exam header right before the second Problem 1.
    let splitLine = secondP1;
    for (let back = 1; back <= 5 && secondP1 - back > firstP1; back++) {
      const candidate = lines[secondP1 - back]!.trim();
      if (!candidate) {
        splitLine = secondP1 - back + 1;
        break;
      }
      if (candidate.length > 100 || /[.?!]$/.test(candidate)) break;
      splitLine = secondP1 - back;
    }

    const firstHalf = lines.slice(0, splitLine).join("\n").trim();
    const secondHalf = lines.slice(splitLine).join("\n").trim();
    if (firstHalf.length < 200 || secondHalf.length < 200) continue;

    const lang1 = detectLanguage(firstHalf);
    const lang2 = detectLanguage(secondHalf);
    if (lang1 && lang2 && lang1 !== lang2) {
      if (preferred === lang2) return secondHalf;
      return firstHalf;
    }
  }

  return text;
}

function collapseBlankLines(text: string): string {
  return text.replace(/\n{3,}/g, "\n\n").trim();
}

function softTruncate(text: string, maxChars: number): string {
  const window = text.slice(0, maxChars);
  const paraBreak = window.lastIndexOf("\n\n");
  if (paraBreak >= Math.floor(maxChars * 0.7)) {
    return window.slice(0, paraBreak).trimEnd();
  }
  const lineBreak = window.lastIndexOf("\n");
  if (lineBreak >= Math.floor(maxChars * 0.8)) {
    return window.slice(0, lineBreak).trimEnd();
  }
  const spaceBreak = window.lastIndexOf(" ");
  if (spaceBreak >= Math.floor(maxChars * 0.9)) {
    return window.slice(0, spaceBreak).trimEnd();
  }
  return window.trimEnd();
}
