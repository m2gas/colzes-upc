import { randomBytes } from "node:crypto";
import type { LiveSolutionsConfig } from "./practice-exam-live.js";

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
  /** When true and no solutions are present yet, shows a subtle localized on-demand solutions note (hidden in print). */
  solutionsOnDemand?: boolean;
  /** Loopback live-solutions bridge details while solutions are still arriving. */
  liveSolutions?: LiveSolutionsConfig;
}

/** Pinned so every Practice Exam renders the same; loaded from a CDN, so formulas need a connection. */
const CDN = "https://cdn.jsdelivr.net";
const KATEX = `${CDN}/npm/katex@0.16.11/dist`;
const KATEX_SRI = {
  css: "sha384-nB0miv6/jRmo5UMMR1wu3Gz6NLsoTkbqJghGIsx//Rlm+ZU03BU6SQNC66uf4l5+",
  js: "sha384-7zkQWkzuo3B5mTepMUcHkMB5jZaolc2xDwL6VFqjFALcbeS9Ggm/Yr2r3Dy4lfFg",
  autoRender: "sha384-43gviWU0YVjaDtb/GhzOouOXtZMP/7XUzwPTstBeZFe/+rCMvRwr4yROQP43s0Xk",
} as const;
/** National Park (SIL OFL 1.1): all weights in one 39 KB file, with every letter of Catalan, Spanish and English. */
const FONT = `${CDN}/npm/@fontsource-variable/national-park@5.3.0/files/national-park-latin-wght-normal.woff2`;

export const PAGE_LANGUAGES = ["ca", "es", "en"] as const;
export type PageLanguage = (typeof PAGE_LANGUAGES)[number];

interface Labels {
  question: string;
  solution: string;
  solutions: string;
  solutionsOnDemand: string;
  solutionLoading: string;
  solutionStillWaiting: string;
  solutionOffline: string;
  based: string;
  sources: string;
  note: string;
  timer: string;
  start: string;
  pause: string;
  resume: string;
  previous: string;
  next: string;
  done: string;
  toDark: string;
  toLight: string;
}

const LABELS: Record<PageLanguage, Labels> = {
  ca: {
    question: "Pregunta", solution: "Solució", solutions: "Solucions",
    solutionsOnDemand: "Solucions disponibles sota demanda: demana-les al xat quan vulguis i recarrega aquesta pàgina (el temporitzador i el progrés es conserven).",
    solutionLoading: "Preparant les solucions…",
    solutionStillWaiting: "Encara no han arribat. Si el xat ja ha acabat, demana-hi les solucions i apareixeran aquí automàticament.",
    solutionOffline: "Les solucions encara no han arribat. Demana-les al xat i recarrega aquesta pàgina.",
    based: "Basada en", sources: "Exàmens consultats",
    note: "Examen de pràctica escrit per una IA a partir d'exàmens reals. No és un examen oficial de la UPC.",
    timer: "Temps", start: "Comença", pause: "Pausa", resume: "Continua", previous: "Anterior", next: "Següent", done: "Feta",
    toDark: "Canvia al mode fosc", toLight: "Canvia al mode clar",
  },
  es: {
    question: "Pregunta", solution: "Solución", solutions: "Soluciones",
    solutionsOnDemand: "Soluciones disponibles bajo demanda: pídelas en el chat cuando quieras y recarga esta página (el temporizador y el progreso se conservan).",
    solutionLoading: "Preparando las soluciones…",
    solutionStillWaiting: "Todavía no han llegado. Si el chat ya ha terminado, pídelas ahí y aparecerán aquí automáticamente.",
    solutionOffline: "Las soluciones todavía no han llegado. Pídelas en el chat y recarga esta página.",
    based: "Basada en", sources: "Exámenes consultados",
    note: "Examen de práctica escrito por una IA a partir de exámenes reales. No es un examen oficial de la UPC.",
    timer: "Tiempo", start: "Empezar", pause: "Pausa", resume: "Continuar", previous: "Anterior", next: "Siguiente", done: "Hecha",
    toDark: "Cambiar al modo oscuro", toLight: "Cambiar al modo claro",
  },
  en: {
    question: "Question", solution: "Solution", solutions: "Solutions",
    solutionsOnDemand: "Solutions are available on demand: ask for them in chat whenever you're ready, then reload this page (your timer and progress are preserved).",
    solutionLoading: "Preparing solutions…",
    solutionStillWaiting: "Still waiting for solutions. If the chat turn already finished, ask for them there and they'll appear here automatically.",
    solutionOffline: "Solutions haven't arrived yet. Ask for them in chat and reload this page.",
    based: "Based on", sources: "Source Exams",
    note: "Practice Exam written by an AI from real past Exams. Not an official UPC Exam.",
    timer: "Time", start: "Start", pause: "Pause", resume: "Resume", previous: "Previous", next: "Next", done: "Done",
    toDark: "Switch to dark mode", toLight: "Switch to light mode",
  },
};

/** Elements the agent's fragments may not contain. The page's CSP also blocks any script but ours. */
const FORBIDDEN = /<\s*\/?\s*(script|iframe|object|embed|meta|base|link|form|style|html|head|body)\b/i;
export const forbiddenElement = (html: string): string | undefined => FORBIDDEN.exec(html)?.[1]?.toLowerCase();

const escape = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const cite = (e: ExamCitation, newTab = false) =>
  `<a href="${escape(e.uri)}"${newTab ? ' target="_blank" rel="noopener"' : ""}>${escape(e.title)}${e.year === null ? "" : `, ${e.year}`}</a>`;

/** "2026-11-28" as the page's language writes dates; anything else as it is. */
function longDate(date: string, language: PageLanguage): string {
  const day = new Date(date);
  if (Number.isNaN(day.getTime())) return date;
  return new Intl.DateTimeFormat(language === "en" ? "en-GB" : language, { dateStyle: "long", timeZone: "UTC" }).format(day);
}

/** The pen tick of done questions, also the one in the "Feta" box. */
const TICK = "M4.5 13.5c1.8 1.2 3.4 3.2 4.6 5.6C11.5 13 15 8.2 20.5 4";

/*
 * The page is a technical drawing sheet: `body::before` is its frame, whose
 * thick outline hides what scrolls past it, the question links are the zones
 * down its left side, and the title, timer and bar form the title block, fixed
 * to its corner (on a narrow page only the bar is, and the rest comes first).
 * They are placed one by one, not as a grid, so a fragment that breaks the
 * nesting can't move them.
 *
 * Classes and ids are prefixed so that the agent's fragments don't collide with
 * them. `.js` goes on <html> once the script at the end has run; without it (say, a
 * fragment broke the page) every question shows, with the solutions at the end. KaTeX draws roots as <svg>: rules for diagrams
 * must leave those alone (`:not(.katex svg)`). HTML matches [type=a] and
 * [type=A] alike, so the script marks the capital ones with `cz-upper`.
 *
 * `font-display:optional` never swaps fonts once text shows: a first load on a
 * slow connection keeps the system's font.
 */
const CSS = `@font-face{font-family:"National Park";src:url(${FONT}) format("woff2");font-weight:200 800;font-display:optional}
:root{color-scheme:light;--bg:#fff;--ink:#181817;--soft:#575652;--line:#ceccc6;--rule:#181817;--accent:#c5381c;--sel:#ece9e2;--hover:#f4f3ef;--f:14px;--block:5.5rem;--zone:3.4rem;
--sans:"National Park",Bahnschrift,"Segoe UI",-apple-system,BlinkMacSystemFont,Roboto,"Noto Sans",sans-serif;--mono:ui-monospace,"Cascadia Code","SF Mono",Menlo,Consolas,"Liberation Mono",monospace;
--tick:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'%3E%3Cpath d='${TICK}' fill='none' stroke='%23000' stroke-width='2.8' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E")}
*,*::before,*::after{box-sizing:border-box}[hidden]{display:none!important}html{-webkit-text-size-adjust:100%;text-size-adjust:100%;scrollbar-color:var(--line) transparent;scroll-padding:2rem 0 calc(var(--block) + 2rem)}
body{margin:0;background:var(--bg);color:var(--ink);font:400 1.1rem/1.6 var(--sans);overflow-wrap:break-word}
body::before{content:"";position:fixed;inset:var(--f);border:2px solid var(--rule);outline:var(--f) solid var(--bg);pointer-events:none;z-index:3}
a{color:inherit;text-decoration-thickness:1px;text-underline-offset:.18em}::selection{background:var(--sel);color:var(--ink)}:focus-visible{outline:2px solid var(--accent);outline-offset:2px}summary{cursor:pointer}
html:not(.js) .cz-js{display:none!important}.cz-vh{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
button{font:inherit;color:inherit;background:none;border:0;padding:0;cursor:pointer}h1,h2{margin:0;text-wrap:balance}
.cz-head,.cz-timer,.cz-bar{position:fixed;bottom:var(--f);height:var(--block);background:var(--bg);border:solid var(--rule);z-index:4}:is(.cz-head,.cz-timer,.cz-bar,.cz-list,.cz-sol) :focus-visible{outline-offset:-4px}
.cz-head{left:var(--f);right:calc(var(--f) + 27rem);border-width:2px 0 2px 2px;display:flex}html:not(.js) .cz-head{right:var(--f);border-right-width:2px}.cz-head>div{flex:1;min-width:0;overflow:auto;padding:.3rem 1.25rem;display:flex;flex-direction:column}.cz-head>div::before,.cz-head>div::after{content:"";margin:auto}
h1{font-size:1.15rem;line-height:1.2;font-weight:650}.cz-meta{margin:.15rem 0 0;color:var(--soft);font-size:.9rem;line-height:1.35}.cz-meta span+span::before{content:", "}
html:not(.cz-modes) .cz-mode{display:none!important}.cz-mode{flex:none;width:3.4rem;border-left:1px solid var(--rule)}.cz-mode>span{display:grid;place-items:center;height:100%}.cz-mode svg{width:1.25rem;height:1.25rem;fill:none;stroke:currentColor;stroke-width:1.7;stroke-linecap:round;stroke-linejoin:round}.cz-mode>.cz-sun{display:none}
.cz-timer{right:calc(var(--f) + 18.5rem);width:8.5rem;border-width:2px 0 2px 1px;display:grid;grid-template-rows:1fr 2.4rem}.cz-timer>span{display:grid;place-items:center;font-size:1.4rem;font-weight:500;line-height:1;font-variant-numeric:tabular-nums}.cz-timer button{border-top:1px solid var(--rule);font-size:.95rem;font-weight:550}
.cz-bar{right:var(--f);width:18.5rem;border-width:2px 2px 2px 1px}.cz-bar>div{display:grid;height:100%;grid-template:1fr 2.4rem/4rem 6.5rem 1fr}.cz-bar output{grid-area:1/2;display:grid;place-items:center;font-size:1.25rem;font-weight:600;font-variant-numeric:tabular-nums}.cz-bar label{grid-area:2/2;border-top:1px solid var(--rule);display:flex;gap:.55rem;align-items:center;justify-content:center;font-size:.98rem;cursor:pointer}
.cz-bar button{display:flex;align-items:center;justify-content:center;gap:.55rem}.cz-bar button[aria-disabled=true]>*{opacity:.38}.cz-bar button[aria-disabled=true]{cursor:default}#cz-prev{grid-area:1/1/3/2;border-right:1px solid var(--rule)}#cz-next{grid-area:1/3/3/4;border-left:1px solid var(--rule);font-weight:650}#cz-next:not([aria-disabled=true]){background:var(--ink);color:var(--bg)}#cz-next:focus-visible{outline-color:currentColor}
.cz-bar svg{width:1.4rem;height:.95rem;fill:none;stroke:currentColor;stroke-width:1.7;stroke-linecap:round;stroke-linejoin:round;flex:none}:is(.cz-mode,.cz-timer button,#cz-prev:not([aria-disabled=true]),.cz-bar label,.cz-list a,.cz-sol>summary):hover{background:var(--hover)}
.cz-bar input{appearance:none;width:1.15rem;height:1.15rem;margin:0;border:1.5px solid;border-radius:0;flex:none;cursor:pointer}.cz-bar input:checked{background:var(--ink)}.cz-bar input:checked::after{content:"";display:block;height:100%;background:var(--bg);-webkit-mask:var(--tick) center/contain no-repeat;mask:var(--tick) center/contain no-repeat}
.cz-list{position:fixed;left:calc(var(--f) + 2px);top:calc(var(--f) + 2px);bottom:calc(var(--f) + var(--block));width:var(--zone);margin:0;padding:0;list-style:none;border-right:1px solid var(--rule);display:flex;flex-direction:column;overflow:auto;scrollbar-width:none;z-index:2;background:var(--bg)}.cz-list li{flex:1 0 2.75rem;display:flex}.cz-list li+li{border-top:1px solid var(--rule)}
.cz-list a{flex:1;display:grid;place-items:center;position:relative;text-decoration:none;font-size:1.05rem;color:var(--soft)}.cz-list a[aria-current]{color:var(--ink);font-weight:700;font-size:1.35rem}.cz-list a[aria-current]::before,.cz-list a[aria-current]::after{content:"";position:absolute;top:calc(50% - 1px);width:12px;height:2px;background:var(--accent);left:0}.cz-list a[aria-current]::after{left:auto;right:0}.cz-n{position:relative}.cz-n svg{display:none;position:absolute;left:80%;top:-.5rem;width:.95rem;height:.95rem;fill:none;stroke:var(--ink);stroke-width:3;stroke-linecap:round;stroke-linejoin:round}.cz-done .cz-n svg{display:block}
.cz-stage{min-width:0;padding:calc(var(--f) + 3.2rem) calc(var(--f) + clamp(1.5rem,6vw,5rem)) calc(var(--f) + var(--block) + 4rem);margin-left:var(--zone)}.cz-stage>.cz-col{max-width:45rem;margin:0 auto}.js .cz-item:not(.cz-on){display:none}html:not(.js) .cz-q{margin-bottom:4rem}
.cz-q>header{display:flex;align-items:baseline;gap:1rem;margin-bottom:1.6rem}.cz-q>header h2{font-size:1.9rem;line-height:1.1;font-weight:500;white-space:nowrap}.cz-q>header::after{content:"";order:1;flex:1;border-top:1px solid var(--rule);align-self:center}.cz-marks{order:2;font-weight:500;text-align:right}
.cz-sol{margin-top:2.2rem;border:1px solid var(--rule)}.cz-sol>summary{list-style:none;padding:.7rem 1.1rem;font-weight:600;display:flex;justify-content:space-between;align-items:center}.cz-sol>summary::-webkit-details-marker{display:none}.cz-sol>summary::after{content:"";width:.7rem;height:.7rem;border:solid;border-width:0 2px 2px 0;transform:translateY(-.2rem) rotate(45deg)}.cz-sol[open]>summary::after{transform:translateY(.15rem) rotate(225deg)}.cz-sol[open]>summary{border-bottom:1px solid var(--rule)}.cz-sol>.cz-body{padding:1.2rem 1.1rem 1.5rem}
.cz-body{min-width:0;overflow-x:auto;overflow-y:hidden;text-wrap:pretty}.cz-body>:first-child{margin-top:0}.cz-body>:last-child{margin-bottom:0}.cz-body p{margin:.9rem 0}
.cz-body ol{padding:0;margin:1.4rem 0 0;list-style:none}.cz-body ol>li{position:relative;padding-left:2.6rem;margin-top:.8rem}.cz-body ol>li::before{content:counter(list-item) ")";position:absolute;left:0;top:0;font-weight:650}.cz-body ol[type=a]>li::before{content:counter(list-item,lower-alpha) ")"}.cz-body ol[type=i]>li::before{content:counter(list-item,lower-roman) ")"}.cz-upper>li::before{text-transform:uppercase}.cz-body li ol{margin:.4rem 0 0}.cz-body li ol>li{margin-top:.35rem}.cz-body li ol>li::before{font-weight:500}
.cz-body svg:not(.katex svg),.cz-body img{max-width:100%;height:auto}.cz-body svg:not(.katex svg){display:block;margin:1.4rem auto;background:#fff;color:#1a1a1a;padding:12px}
.cz-body table{display:block;width:max-content;max-width:100%;overflow-x:auto;border:2px solid var(--rule);border-collapse:collapse;margin:1.5rem auto;font-variant-numeric:tabular-nums}.cz-body td,.cz-body th{border:1px solid var(--line);padding:.42rem .95rem;text-align:center;font-weight:400}.cz-body th{font-weight:600}.cz-body tr:first-child>*{border-top:0}.cz-body tr:last-child>*{border-bottom:0}.cz-body tr>:first-child{border-left:0}.cz-body tr>:last-child{border-right:0}.cz-body thead tr:last-child>*{border-bottom:1px solid var(--rule)}
.cz-body pre{overflow-x:auto;border:1px solid var(--rule);margin:1.4rem 0;padding:1rem 1.15rem;font:.92rem/1.6 var(--mono)}.cz-body code{font-family:var(--mono);font-size:.86em}.cz-body pre code{font-size:1em}
.cz-body .katex{font-size:1.12em}.cz-body .katex-display{overflow-x:auto;overflow-y:hidden;padding:.2em 0}
.cz-cite,.cz-sources{font-size:.92rem;color:var(--soft);line-height:1.5}.cz-cite{margin:2rem 0 0}.cz-sources{margin-top:2.6rem}.cz-sources h2{font-size:1rem;color:var(--ink);font-weight:600;margin-bottom:.3rem}.cz-sources ul{padding-left:1.1rem;margin:0}.cz-solutions>h2{font-size:1.9rem;font-weight:500}.cz-ondemand{margin:1.6rem 0 0;padding:.75rem 1rem;border:1px dashed var(--line);color:var(--soft);font-size:.92rem;line-height:1.5}.cz-sol-status{margin:0;color:var(--soft);font-size:.95rem}
@media screen and (max-width:64rem){:root{--f:8px;--block:3.6rem}.cz-app{padding:calc(var(--f) + 2px) calc(var(--f) + 2px) 0}.cz-head,.cz-timer,.cz-list{position:static;width:auto;height:auto;border:0;border-bottom:1px solid var(--rule)}html:not(.js) .cz-head{border-right:0}.cz-head>div{padding:.8rem 1rem}h1{font-size:1.25rem}.cz-mode{width:3rem}
.cz-timer{display:flex;justify-content:space-between}.cz-timer>span{padding:0 1rem}.cz-timer button{min-height:2.9rem;padding:0 1.2rem;border:0;border-left:1px solid var(--rule)}.cz-list{flex-direction:row;flex-wrap:wrap}.cz-list li{flex:0 0 2.9rem;height:2.9rem;border:solid var(--rule);border-width:0 1px 1px 0!important;margin-bottom:-1px}.cz-list a[aria-current]::before,.cz-list a[aria-current]::after{left:calc(50% - 1px);top:0;width:2px;height:8px}.cz-list a[aria-current]::after{top:auto;bottom:0}.cz-n svg{left:72%;top:-.3rem;width:.85rem;height:.85rem}
.cz-stage{margin:0;padding:1.7rem 1.1rem calc(var(--f) + var(--block) + 2.5rem)}.cz-bar{left:var(--f);width:auto;border-width:2px}.cz-bar>div{grid-template:1fr/4rem 1fr 1fr 8rem}.cz-bar label{grid-area:1/3;border:0;border-left:1px solid var(--rule)}#cz-prev{grid-area:1/1}#cz-next{grid-area:1/4}}
@media screen and (max-width:34rem){body{font-size:1.06rem}.cz-q>header h2{font-size:1.65rem}.cz-bar .cz-word{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}.cz-bar>div{grid-template-columns:3.6rem 1fr 1.3fr 3.6rem}.cz-body .katex-display .katex{font-size:.95em}.cz-body ol>li{padding-left:2rem}}
@media (forced-colors:active){body::before{forced-color-adjust:none;border-color:CanvasText;outline-color:Canvas}.cz-bar input{appearance:auto}.cz-bar input::after{content:none!important}.cz-list a[aria-current]{text-decoration:underline}.cz-n svg{stroke:CanvasText}}
@page{size:A4;margin:18mm 18mm 20mm;@bottom-center{content:counter(page) " / " counter(pages);font:9pt system-ui,sans-serif;color:#555}}
@media print{html{font-size:13px}:root{--ink:#111;--soft:#444;--rule:#111;--line:#aaa;--bg:#fff}body{font-size:10.5pt;line-height:1.45}body::before{content:none}.cz-list,.cz-timer,.cz-mode,.cz-bar,.cz-sol-live,.cz-ondemand{display:none!important}.cz-head{position:static;height:auto;border-width:1.5pt!important;margin-bottom:8mm;break-after:avoid}.cz-head>div{display:block;padding:4mm 5mm}h1{font-size:17pt}.cz-meta{font-size:10pt}.cz-stage{margin:0;padding:0}.cz-stage>.cz-col{max-width:none}.js .cz-item:not(.cz-on){display:block}
.cz-q,html:not(.js) .cz-q{margin-bottom:9mm;break-inside:avoid}.cz-q>header{margin-bottom:3mm}.cz-q>header h2,.cz-solutions>h2{font-size:14pt;font-weight:600}.cz-solutions{break-before:page}.cz-solutions>h2{margin-bottom:5mm}.cz-sol{border:0;margin:0 0 7mm}.cz-sol>summary,.cz-sol[open]>summary{border:0;padding:0 0 2mm}.cz-sol>summary::after{content:none!important}.cz-sol>.cz-body{padding:0}.cz-cite{margin-top:4mm;font-size:8.5pt}.cz-sources{font-size:8.5pt;margin-top:5mm;break-inside:avoid;break-before:avoid}
.cz-body,.cz-body table{overflow:visible}.cz-body svg:not(.katex svg){padding:0}.cz-body pre{white-space:pre-wrap;overflow-wrap:anywhere;font-size:8.5pt;padding:3mm}h2,summary{break-after:avoid}.cz-body pre,.cz-body table,.cz-body li,.cz-body svg,.katex-display{break-inside:avoid}p{orphans:3;widows:3}}`;

/**
 * Everything dark mode changes, in a sheet of its own after CSS. Its `media`
 * alone decides whether it applies: SYSTEM_DARK in the file, "screen" or
 * "not all" once the student chooses. All three leave print light.
 */
const DARK_CSS = `:root{color-scheme:dark;--bg:#151514;--ink:#f0eee9;--soft:#a7a39b;--line:#3d3b37;--rule:#7a766e;--accent:#f2845c;--sel:#2c2a26;--hover:#201f1d}
.cz-mode>.cz-sun{display:grid}.cz-mode>.cz-moon{display:none}
.cz-body :is([style*="background"],[bgcolor]){color:#181817}.cz-body :is([style*="color"],[color]):not([style*="background"],[bgcolor],svg *,.katex *){color:inherit!important}.cz-body img{background:#fff}`;
const SYSTEM_DARK = "screen and (prefers-color-scheme:dark)";

/**
 * The light/dark button. Runs in the head, before anything is painted or
 * fetched, so a remembered mode doesn't flash and no fragment can break it. The
 * choice is one localStorage key saying "dark" or "light". The icon and the
 * label need no script: DARK_CSS swaps them.
 */
const MODE_JS = `(()=>{const sheet=document.getElementById("cz-dark"),scheme=document.querySelector("meta[name=color-scheme]"),key="colzes:mode";
const set=(mode)=>{sheet.media=mode==="dark"?"screen":"not all";scheme.content=mode};
try{const mode=localStorage.getItem(key);if(mode==="dark"||mode==="light")set(mode)}catch{}
document.documentElement.classList.add("cz-modes");
document.addEventListener("click",e=>{if(!e.target.closest("#cz-mode"))return;const mode=matchMedia(sheet.media).matches?"light":"dark";set(mode);try{localStorage.setItem(key,mode)}catch{}});
})()`;

/**
 * Shows one question at a time with its solution under it, and runs the timer.
 * Printing puts every question first and the solutions, open, at the end.
 * Progress lives in sessionStorage (this tab, this file), so a reload doesn't
 * lose it; time with the page closed isn't counted.
 */
const PAGE_JS = String.raw`(()=>{
const all=(s,r=document)=>[...r.querySelectorAll(s)],id=(n)=>document.getElementById("cz-"+n);
const items=all(".cz-item"),links=all(".cz-list a"),clock=id("clock"),run=id("run"),done=id("done");
let solutions=document.querySelector(".cz-solutions");
const key="colzes:"+location.pathname;let state={at:0,done:[],ms:0,running:false};
try{const saved=JSON.parse(sessionStorage.getItem(key));if(saved&&Array.isArray(saved.done))state={...state,...saved}}catch{}
const place=(end)=>{if(!solutions)return;all(".cz-sol:not(.cz-sol-live)").forEach(d=>(end?solutions:items[d.dataset.q-1]).append(d));solutions.hidden=!end};
let since=0;const elapsed=()=>state.ms+(since?Date.now()-since:0);
const save=()=>{try{sessionStorage.setItem(key,JSON.stringify({...state,ms:elapsed(),running:!!since}))}catch{}};
const two=(n)=>String(n).padStart(2,"0");
const tick=()=>{const s=Math.floor(elapsed()/1000);clock.textContent=Math.floor(s/3600)+":"+two(Math.floor(s/60)%60)+":"+two(s%60);run.textContent=since?run.dataset.pause:s?run.dataset.resume:run.dataset.start};
const toggle=()=>{if(since){state.ms=elapsed();since=0}else since=Date.now();tick();save()};
const reach=()=>all(".cz-head>div,.cz-on pre,.cz-on table,.cz-on .katex-display,.cz-on .cz-body").forEach(e=>{if(e.scrollWidth>e.clientWidth||e.matches(".cz-head>div")&&e.scrollHeight>e.clientHeight)e.tabIndex=0;else e.removeAttribute("tabindex")});
const show=(n,move)=>{state.at=Math.max(0,Math.min(items.length-1,n||0));const at=state.at;
items.forEach((e,k)=>e.classList.toggle("cz-on",k===at));
links.forEach((a,k)=>{if(k===at)a.setAttribute("aria-current","step");else a.removeAttribute("aria-current");a.classList.toggle("cz-done",!!state.done[k]);a.querySelector(".cz-state").textContent=state.done[k]?", "+done.dataset.label:""});
done.checked=!!state.done[at];id("at").textContent=(at+1)+" / "+items.length;id("prev").setAttribute("aria-disabled",at===0);id("next").setAttribute("aria-disabled",at===items.length-1);
if(move){links[at].scrollIntoView({block:"nearest"});scrollTo(0,document.querySelector(".cz-stage").offsetTop)}reach();save()};
links.forEach((a,k)=>a.addEventListener("click",e=>{e.preventDefault();show(k,true)}));
const step=(by)=>{const to=state.at+by;if(to>=0&&to<items.length)show(to,true)};
id("prev").addEventListener("click",()=>step(-1));id("next").addEventListener("click",()=>step(1));
done.addEventListener("change",()=>{state.done[state.at]=done.checked;show(state.at)});run.addEventListener("click",toggle);
addEventListener("keydown",e=>{if(e.altKey||e.ctrlKey||e.metaKey||e.shiftKey||e.target.closest("input,[tabindex]"))return;if(e.key==="ArrowRight")step(1);if(e.key==="ArrowLeft")step(-1)});
document.addEventListener("toggle",reach,true);addEventListener("resize",reach);addEventListener("load",reach);addEventListener("pagehide",save);
let shut=[];addEventListener("beforeprint",()=>{place(true);shut=all("details:not([open]):not(.cz-sol-live)");shut.forEach(d=>{d.open=true})});
addEventListener("afterprint",()=>{shut.forEach(d=>{d.open=false});place(false)});
const upper=(r)=>all("ol",r).forEach(e=>{if(/^[AI]$/.test(e.getAttribute("type")||""))e.classList.add("cz-upper")});
all(".cz-body").forEach(upper);
all(".cz-sources a").forEach(a=>{a.target="_blank";a.rel="noopener"});
place(false);
const main=document.querySelector("main"),liveRaw=main&&main.dataset.live;
if(liveRaw){
let live=null;try{live=JSON.parse(liveRaw)}catch{}
if(live&&live.origin&&live.handle&&live.token){
const pending=new Map();
items.forEach((item,k)=>{if(item.querySelector(".cz-sol"))return;const n=k+1,d=document.createElement("details"),s=document.createElement("summary"),b=document.createElement("div"),p=document.createElement("p");
d.className="cz-sol cz-sol-live";d.dataset.q=String(n);s.textContent=live.solution+" "+n;b.className="cz-body";p.className="cz-sol-status";p.textContent=live.loading;b.append(p);d.append(s,b);item.append(d);pending.set(n,d)});
if(pending.size){
const od=document.querySelector(".cz-ondemand");if(od)od.hidden=true;
const katexOpts={throwOnError:false,delimiters:[{left:"$$",right:"$$",display:true},{left:"\\[",right:"\\]",display:true},{left:"$",right:"$",display:false},{left:"\\(",right:"\\)",display:false}]};
const ensureSection=()=>{if(solutions)return;solutions=document.createElement("section");solutions.className="cz-solutions";solutions.hidden=true;const h=document.createElement("h2");h.textContent=live.solutions;solutions.append(h);const src=document.querySelector(".cz-sources");if(src)src.before(solutions)};
let es=null,finished=false,fails=0,waitTimer=0;
const closeEs=()=>{if(waitTimer){clearTimeout(waitTimer);waitTimer=0}if(es){es.close();es=null}};
const setStatus=(msg)=>pending.forEach(d=>{const st=d.querySelector(".cz-sol-status");if(st)st.textContent=msg});
const markOffline=()=>setStatus(live.offline);
const apply=(payload)=>{if(!payload||typeof payload.solutions!=="object")return;let added=false;
Object.entries(payload.solutions).forEach(([k,html])=>{const n=Number(k),d=pending.get(n);if(!d||typeof html!=="string"||!html)return;
const b=d.querySelector(".cz-body");b.innerHTML=html;d.classList.remove("cz-sol-live");upper(b);if(window.renderMathInElement)window.renderMathInElement(b,katexOpts);pending.delete(n);added=true});
if(added){ensureSection();reach()}
if(payload.done||pending.size===0){finished=true;closeEs()}};
const base=live.origin+"/exams/"+encodeURIComponent(live.handle);const qs="?token="+encodeURIComponent(live.token);
const pull=()=>{if(finished||pending.size===0)return;fetch(base+"/solutions"+qs).then(r=>{if(!r.ok)throw new Error(String(r.status));return r.json()}).then(apply).catch(()=>{if(!es)markOffline()})};
pending.forEach((d,n)=>d.addEventListener("toggle",()=>{if(d.open&&pending.has(n))pull()}));
if(live.waiting)waitTimer=setTimeout(()=>{if(!finished&&pending.size&&es)setStatus(live.waiting)},90000);
if(typeof EventSource==="function"){es=new EventSource(base+"/events"+qs);es.addEventListener("solutions",e=>{fails=0;try{apply(JSON.parse(e.data))}catch{}});es.onerror=()=>{fails++;if(finished||pending.size===0){closeEs();return}if(fails>=2){closeEs();pull()}}}else pull();
addEventListener("pagehide",closeEs);
}}}
document.documentElement.classList.add("js");if(state.running)since=Date.now();show(state.at);tick();setInterval(()=>{if(since)tick()},500);
})()`;

const modeButton = (t: Labels) => {
  const face = (name: string, label: string, icon: string) =>
    `<span class="cz-${name}" title="${label}"><svg viewBox="0 0 24 24" aria-hidden="true">${icon}</svg><span class="cz-vh">${label}</span></span>`;
  return (
    `<button type="button" id="cz-mode" class="cz-mode">` +
    face("moon", t.toDark, `<path d="M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5z"/>`) +
    face("sun", t.toLight, `<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>`) +
    `</button>`
  );
};

const arrow = (path: string) => `<svg viewBox="0 0 24 16" aria-hidden="true"><path d="${path}"/></svg>`;

const LOOPBACK_ORIGIN = /^http:\/\/127\.0\.0\.1:\d+$/;

/**
 * The whole HTML page. The agent supplies only the questions and solutions;
 * the layout, KaTeX, citations and print rules are the same every time, so it
 * doesn't spend minutes writing them out.
 */
export function renderPracticeExam(page: PracticeExamPage): string {
  const t = LABELS[page.language];
  const nonce = randomBytes(16).toString("base64");
  const hasPendingSolutions = page.questions.some((q) => !q.solution_html);
  const liveOrigin =
    hasPendingSolutions && page.liveSolutions && LOOPBACK_ORIGIN.test(page.liveSolutions.origin)
      ? page.liveSolutions.origin
      : undefined;
  const csp =
    `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline' ${CDN}; ` +
    `font-src ${CDN}; img-src data:;${liveOrigin ? ` connect-src ${liveOrigin};` : ""} base-uri 'none'; form-action 'none'`;
  const liveAttr =
    liveOrigin && page.liveSolutions
      ? ` data-live="${escape(
          JSON.stringify({
            origin: liveOrigin,
            handle: page.liveSolutions.handle,
            token: page.liveSolutions.token,
            solution: t.solution,
            solutions: t.solutions,
            loading: t.solutionLoading,
            waiting: t.solutionStillWaiting,
            offline: t.solutionOffline,
          }),
        )}"`
      : "";
  const questions = page.questions
    .map(
      (q, i) => `<div class="cz-item"><section class="cz-q" id="cz-q${i + 1}"><header><h2>${t.question} ${i + 1}</h2>${q.marks ? `<span class="cz-marks">${escape(q.marks)}</span>` : ""}</header>
<div class="cz-body">${q.html}</div>
<p class="cz-cite">${t.based}: ${q.sources.map((s) => cite(s, true)).join("; ")}</p></section></div>`,
    )
    .join("\n");
  const links = page.questions
    .map(
      (q, i) =>
        `<li><a href="#cz-q${i + 1}"><span class="cz-n" aria-hidden="true">${i + 1}<svg viewBox="0 0 24 24"><path d="${TICK}"/></svg></span>` +
        `<span class="cz-name cz-vh">${t.question} ${i + 1}${q.marks ? `, ${escape(q.marks)}` : ""}</span><span class="cz-state cz-vh"></span></a></li>`,
    )
    .join("");
  const solutions = page.questions
    .map((q, i) =>
      q.solution_html
        ? `<details class="cz-sol" data-q="${i + 1}"><summary>${t.solution} ${i + 1}</summary><div class="cz-body">${q.solution_html}</div></details>`
        : "",
    )
    .filter(Boolean)
    .join("\n");
  const onDemandNote = !solutions && page.solutionsOnDemand ? `<p class="cz-ondemand">${t.solutionsOnDemand}</p>` : "";
  const sources = [...new Map(page.questions.flatMap((q) => q.sources).map((s) => [s.uri, s])).values()];
  const meta = [page.subjectCode, longDate(page.date, page.language), page.info].filter(Boolean).map((s) => `<span>${escape(s!)}</span>`);
  return `<!doctype html>
<html lang="${page.language}">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>${escape(page.title)}</title>
<style>${CSS}</style>
<style id="cz-dark" media="${SYSTEM_DARK}">${DARK_CSS}</style>
<script nonce="${nonce}">${MODE_JS}</script>
<link rel="preload" as="font" type="font/woff2" crossorigin href="${FONT}">
<link rel="stylesheet" href="${KATEX}/katex.min.css" integrity="${KATEX_SRI.css}" crossorigin="anonymous">
<script nonce="${nonce}" defer src="${KATEX}/katex.min.js" integrity="${KATEX_SRI.js}" crossorigin="anonymous"></script>
<script nonce="${nonce}" defer src="${KATEX}/contrib/auto-render.min.js" integrity="${KATEX_SRI.autoRender}" crossorigin="anonymous"></script>
<script nonce="${nonce}">
addEventListener("DOMContentLoaded",()=>{if(window.renderMathInElement)renderMathInElement(document.body,{throwOnError:false,delimiters:[{left:"$$",right:"$$",display:true},{left:"\\\\[",right:"\\\\]",display:true},{left:"$",right:"$",display:false},{left:"\\\\(",right:"\\\\)",display:false}]})});
</script>
</head>
<body>
<div class="cz-app">
<header class="cz-head"><div><h1>${escape(page.title)}</h1><p class="cz-meta">${meta.join("")}</p></div>${modeButton(t)}</header>
<div class="cz-timer cz-js"><span id="cz-clock" role="timer" aria-label="${t.timer}">0:00:00</span><button type="button" id="cz-run" data-start="${t.start}" data-pause="${t.pause}" data-resume="${t.resume}">${t.start}</button></div>
<nav class="cz-js" aria-label="${t.question}"><ol class="cz-list">${links}</ol></nav>
<div class="cz-stage"><div class="cz-col">
<main${liveAttr}>
${questions}
</main>
${solutions ? `<section class="cz-solutions"><h2>${t.solutions}</h2>\n${solutions}</section>` : onDemandNote}
<section class="cz-sources"><h2>${t.sources}</h2><ul>${sources.map((s) => `<li>${cite(s)}</li>`).join("")}</ul><p>${t.note}</p></section>
</div></div>
</div>
<div class="cz-bar cz-js"><div><button type="button" id="cz-prev">${arrow("M22 8H2M8 2 2 8l6 6")}<span class="cz-vh">${t.previous}</span></button><label><input type="checkbox" id="cz-done" data-label="${t.done}"> ${t.done}</label><output id="cz-at"></output><button type="button" id="cz-next"><span class="cz-word">${t.next}</span>${arrow("M2 8h20M16 2l6 6-6 6")}</button></div></div>
<script nonce="${nonce}">${PAGE_JS}</script>
</body>
</html>
`;
}
