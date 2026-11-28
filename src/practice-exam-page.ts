import { randomBytes } from "node:crypto";

/** One question as the agent composed it, with the Exams it was based on. */
export interface PracticeQuestion {
  html: string;
  marks?: string;
  solution_html?: string;
  sources: ExamCitation[];
}

export interface ExamCitation {
  title: string;
  year: number | null;
  uri: string;
}

export interface PracticeExamPage {
  title: string;
  subjectCode: string;
  info?: string;
  language: PageLanguage;
  date: string;
  questions: PracticeQuestion[];
}

/** Pinned so every Practice Exam renders the same; loaded from a CDN, so formulas need a connection. */
const CDN = "https://cdn.jsdelivr.net";
const KATEX = `${CDN}/npm/katex@0.16.11/dist`;

export const PAGE_LANGUAGES = ["ca", "es", "en"] as const;
export type PageLanguage = (typeof PAGE_LANGUAGES)[number];

const LABELS: Record<PageLanguage, { question: string; solution: string; solutions: string; based: string; sources: string; note: string }> = {
  ca: { question: "Pregunta", solution: "Solució", solutions: "Solucions", based: "Basada en", sources: "Exàmens consultats", note: "Examen de pràctica escrit per una IA a partir d'exàmens reals. No és un examen oficial de la UPC." },
  es: { question: "Pregunta", solution: "Solución", solutions: "Soluciones", based: "Basada en", sources: "Exámenes consultados", note: "Examen de práctica escrito por una IA a partir de exámenes reales. No es un examen oficial de la UPC." },
  en: { question: "Question", solution: "Solution", solutions: "Solutions", based: "Based on", sources: "Source Exams", note: "Practice Exam written by an AI from real past Exams. Not an official UPC Exam." },
};

/** Elements the agent's fragments may not contain. The page's CSP also blocks any script but ours. */
const FORBIDDEN = /<\s*\/?\s*(script|iframe|object|embed|meta|base|link|form|style|html|head|body)\b/i;
export const forbiddenElement = (html: string): string | undefined => FORBIDDEN.exec(html)?.[1]?.toLowerCase();

const escape = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const cite = (e: ExamCitation) => `<a href="${escape(e.uri)}">${escape(e.title)}${e.year === null ? "" : `, ${e.year}`}</a>`;

const CSS = `:root{color-scheme:light}body{max-width:46rem;margin:0 auto;padding:2rem 1rem;font:1.05rem/1.55 Georgia,serif;color:#1a1a1a;background:#fff}
header{border-bottom:2px solid #1a1a1a;margin-bottom:1.5rem}h1{margin:0;font-size:1.6rem}h2{font-size:1.15rem;margin:0 0 .5rem}
.meta,.cite,footer{color:#555;font-size:.85rem}.marks{font-weight:normal;color:#555}section{margin:0 0 2rem}
.q-body,.s-body{overflow-x:auto}svg,img{max-width:100%;height:auto}table{border-collapse:collapse}td,th{border:1px solid #999;padding:.25rem .6rem}
pre{overflow-x:auto;background:#f5f5f5;padding:.7rem}details{border:1px solid #ccc;border-radius:4px;padding:.5rem .8rem;margin:.6rem 0}summary{cursor:pointer;font-weight:bold}
@media print{body{max-width:none;padding:0}.q,details{break-inside:avoid}.solutions,.sources{break-before:page}details{border:0}}`;

/**
 * The whole HTML page. The agent supplies only the questions and solutions;
 * the layout, KaTeX, citations and print rules are the same every time, so it
 * doesn't spend minutes writing them out.
 */
export function renderPracticeExam(page: PracticeExamPage): string {
  const t = LABELS[page.language];
  const nonce = randomBytes(16).toString("base64");
  const csp =
    `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline' ${CDN}; ` +
    `font-src ${CDN}; img-src data:; base-uri 'none'; form-action 'none'`;
  const questions = page.questions
    .map(
      (q, i) => `<section class="q"><h2>${t.question} ${i + 1}${q.marks ? ` <span class="marks">(${escape(q.marks)})</span>` : ""}</h2>
<div class="q-body">${q.html}</div>
<p class="cite">${t.based}: ${q.sources.map(cite).join("; ")}</p></section>`,
    )
    .join("\n");
  const solutions = page.questions
    .map((q, i) => (q.solution_html ? `<details><summary>${t.solution} ${i + 1}</summary><div class="s-body">${q.solution_html}</div></details>` : ""))
    .filter(Boolean)
    .join("\n");
  const sources = [...new Map(page.questions.flatMap((q) => q.sources).map((s) => [s.uri, s])).values()];
  return `<!doctype html>
<html lang="${page.language}">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escape(page.title)}</title>
<link rel="stylesheet" href="${KATEX}/katex.min.css">
<script nonce="${nonce}" defer src="${KATEX}/katex.min.js"></script>
<script nonce="${nonce}" defer src="${KATEX}/contrib/auto-render.min.js"></script>
<script nonce="${nonce}">
addEventListener("DOMContentLoaded",()=>{if(window.renderMathInElement)renderMathInElement(document.body,{throwOnError:false,delimiters:[{left:"\\\\[",right:"\\\\]",display:true},{left:"\\\\(",right:"\\\\)",display:false}]})});
addEventListener("beforeprint",()=>document.querySelectorAll("details").forEach(d=>{d.open=true}));
</script>
<style>${CSS}</style>
</head>
<body>
<header><h1>${escape(page.title)}</h1><p class="meta">${[page.subjectCode, page.date, page.info].filter(Boolean).map((s) => escape(s!)).join(" · ")}</p></header>
<main>
${questions}
</main>
${solutions ? `<section class="solutions"><h2>${t.solutions}</h2>\n${solutions}</section>` : ""}
<section class="sources"><h2>${t.sources}</h2><ul>${sources.map((s) => `<li>${cite(s)}</li>`).join("")}</ul></section>
<footer>${t.note}</footer>
</body>
</html>
`;
}
