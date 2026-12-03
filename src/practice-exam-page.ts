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
  /** When true and no solutions are present yet, shows a subtle localized on-demand solutions note (hidden in print). */
  solutionsOnDemand?: boolean;
}

/** Pinned so every Practice Exam renders the same; loaded from a CDN, so formulas need a connection. */
const CDN = "https://cdn.jsdelivr.net";
const KATEX = `${CDN}/npm/katex@0.16.11/dist`;

export const PAGE_LANGUAGES = ["ca", "es", "en"] as const;
export type PageLanguage = (typeof PAGE_LANGUAGES)[number];

interface Labels {
  question: string;
  solution: string;
  solutions: string;
  solutionsOnDemand: string;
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
    based: "Basada en", sources: "Exàmens consultats",
    note: "Examen de pràctica escrit per una IA a partir d'exàmens reals. No és un examen oficial de la UPC.",
    timer: "Temps", start: "Comença", pause: "Pausa", resume: "Continua", previous: "Anterior", next: "Següent", done: "Feta",
    toDark: "Canvia al mode fosc", toLight: "Canvia al mode clar",
  },
  es: {
    question: "Pregunta", solution: "Solución", solutions: "Soluciones",
    solutionsOnDemand: "Soluciones disponibles bajo demanda: pídelas en el chat cuando quieras y recarga esta página (el temporizador y el progreso se conservan).",
    based: "Basada en", sources: "Exámenes consultados",
    note: "Examen de práctica escrito por una IA a partir de exámenes reales. No es un examen oficial de la UPC.",
    timer: "Tiempo", start: "Empezar", pause: "Pausa", resume: "Continuar", previous: "Anterior", next: "Siguiente", done: "Hecha",
    toDark: "Cambiar al modo oscuro", toLight: "Cambiar al modo claro",
  },
  en: {
    question: "Question", solution: "Solution", solutions: "Solutions",
    solutionsOnDemand: "Solutions are available on demand: ask for them in chat whenever you're ready, then reload this page (your timer and progress are preserved).",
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

/*
 * Classes and ids are prefixed so that the agent's fragments don't collide with
 * them. `.js` goes on <html> once the script at the end has run; without it (say, a
 * fragment broke the page) every question shows, with the solutions at the end. KaTeX draws roots as <svg>: rules for diagrams
 * must leave those alone (`:not(.katex svg)`). HTML matches [type=a] and
 * [type=A] alike, so the script marks the capital ones with `cz-upper`.
 */
const CSS = `:root{color-scheme:light;--bg:#eef1f6;--card:#fff;--ink:#172033;--soft:#56617a;--line:#d7dde8;--accent:#2747c7;--tint:#e8edff;--on:#fff;--code:#f3f5f9;--ok:#0b6b4b;
--sans:"Segoe UI Variable Text","Segoe UI",-apple-system,BlinkMacSystemFont,Roboto,"Noto Sans",sans-serif;--mono:ui-monospace,"Cascadia Code","SF Mono",Menlo,Consolas,"Liberation Mono",monospace;--pad:clamp(1.15rem,4vw,2.75rem)}
*,*::before,*::after{box-sizing:border-box}[hidden]{display:none!important}html{-webkit-text-size-adjust:100%;text-size-adjust:100%}
body{margin:0;background:var(--bg);color:var(--ink);font:1.06rem/1.65 var(--sans);overflow-wrap:break-word}
a{color:inherit;text-underline-offset:2px}:focus-visible{outline:2px solid var(--accent);outline-offset:2px}summary{cursor:pointer}
html:not(.js) .cz-js{display:none!important}.cz-vh{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
.cz-app{display:grid;grid-template-columns:18rem minmax(0,1fr);min-height:100vh}
.cz-rail{position:sticky;top:0;height:100vh;overflow:auto;padding:2rem 1.25rem 1.5rem 1.75rem;display:flex;flex-direction:column;gap:1.5rem;border-right:1px solid var(--line)}
h1{font-size:1.2rem;line-height:1.3;letter-spacing:-.01em;margin:0 0 .5rem;font-weight:650;text-wrap:balance}.cz-meta{margin:0;color:var(--soft);font-size:.86rem;line-height:1.5}.cz-meta span{display:block}
.cz-sub{display:flex;align-items:flex-start;gap:.75rem}.cz-sub>.cz-meta{flex:1;min-width:0}html:not(.cz-modes) .cz-mode{display:none!important}.cz-app .cz-mode{flex:none;width:2.5rem;height:2.5rem;padding:0}.cz-mode>span{display:grid;place-items:center;height:100%}.cz-mode svg{width:1.25rem;height:1.25rem;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}.cz-mode>.cz-sun{display:none}
.cz-timer{display:flex;align-items:center;gap:.75rem;background:var(--card);border:1px solid var(--line);border-radius:10px;padding:.55rem .6rem .55rem 1rem}.cz-timer>span{font-size:1.55rem;font-weight:600;font-variant-numeric:tabular-nums;letter-spacing:-.02em;flex:1;line-height:1.2}
.cz-app button,.cz-bar button{font:600 .9rem/1.2 var(--sans);color:var(--accent);background:var(--tint);border:0;border-radius:7px;padding:.6rem .85rem;cursor:pointer}.cz-bar button[aria-disabled=true]{opacity:.4;cursor:default}
.cz-list{list-style:none;margin:0 -.65rem;padding:0;display:grid;gap:2px}.cz-list a{display:grid;grid-template-columns:auto 1fr auto;align-items:center;gap:.65rem;padding:.5rem .65rem;border-radius:8px;text-decoration:none;font-size:.95rem}.cz-list a:hover{background:color-mix(in srgb,var(--card) 70%,transparent)}.cz-list a[aria-current]{background:var(--card);font-weight:600;box-shadow:0 0 0 1px var(--line)}
.cz-t{white-space:nowrap}.cz-n{min-width:1.7rem;height:1.7rem;border-radius:1rem;border:1.5px solid var(--line);display:grid;place-items:center;font-size:.83rem;font-weight:600;background:var(--card)}.cz-m{color:var(--soft);font-size:.83rem;font-weight:400;max-width:7rem;text-align:right}a[aria-current]>.cz-n{border-color:var(--accent);color:var(--accent)}.cz-done>.cz-n{background:var(--ok)!important;border-color:var(--ok)!important;color:var(--on)!important}
.cz-stage{padding:clamp(1rem,4vw,3.5rem) clamp(1rem,5vw,4.5rem) 7rem;min-width:0}.cz-col{max-width:47rem;margin:0 auto}
.cz-q,.cz-sol{background:var(--card);border:1px solid var(--line);border-radius:14px;margin-bottom:1.25rem}.cz-q{padding:var(--pad)}.js .cz-item:not(.cz-on){display:none}
.cz-q>header{display:flex;justify-content:space-between;align-items:baseline;gap:1rem;margin-bottom:1.4rem}.cz-q>header h2{margin:0;font-size:1.5rem;letter-spacing:-.02em;font-weight:650;line-height:1.2}.cz-marks{color:var(--soft);font-size:.95rem}
.cz-sol>summary{list-style:none;padding:1rem var(--pad);font-weight:600;color:var(--accent);display:flex;justify-content:space-between;align-items:center;border-radius:14px}.cz-sol>summary::-webkit-details-marker{display:none}.cz-sol>summary::after{content:"+";font-size:1.45rem;font-weight:400;line-height:1}.cz-sol[open]>summary::after{content:"–"}.cz-sol>.cz-body{padding:.35rem var(--pad) 2rem}
.cz-body{min-width:0;overflow-x:auto}.cz-body>:first-child{margin-top:0}.cz-body>:last-child{margin-bottom:0}.cz-body p{margin:.9rem 0}
.cz-body ol{padding:0;margin:1.4rem 0 0;list-style:none}.cz-body ol>li{position:relative;padding:.85rem 0 .85rem 2.7rem;border-top:1px solid var(--line)}.cz-body ol>li::before{content:counter(list-item);position:absolute;left:0;top:.82rem;min-width:1.75rem;height:1.75rem;border-radius:6px;background:var(--tint);color:var(--accent);font-weight:650;font-size:.9rem;display:grid;place-items:center}
.cz-body ol[type=a]>li::before{content:counter(list-item,lower-alpha)}.cz-body ol[type=i]>li::before{content:counter(list-item,lower-roman)}.cz-upper>li::before{text-transform:uppercase}
.cz-body li ol{margin:.6rem 0 0}.cz-body li ol>li{border:0;padding:.2rem 0 .2rem 2.1rem}.cz-body li ol>li::before{background:none;top:.2rem;min-width:0;color:var(--soft)}
.cz-body svg:not(.katex svg),.cz-body img{max-width:100%;height:auto}.cz-body svg:not(.katex svg){display:block;margin:1.5rem auto;background:#fff;color:#1a1a1a;border-radius:10px;padding:12px}
.cz-body table{display:block;width:max-content;max-width:100%;overflow-x:auto;border-collapse:collapse;margin:1.4rem auto;font-variant-numeric:tabular-nums}.cz-body td,.cz-body th{border:1px solid var(--line);padding:.45rem .95rem;text-align:center;font-weight:400}.cz-body th{background:var(--code);font-weight:600}
.cz-body pre{overflow-x:auto;background:var(--code);border:1px solid var(--line);border-radius:10px;padding:1rem 1.15rem;font:.9rem/1.6 var(--mono)}.cz-body code{font-family:var(--mono);font-size:.9em}.cz-body pre code{font-size:1em}
.cz-body .katex{font-size:1.1em}.cz-body .katex-display{overflow-x:auto;overflow-y:hidden;padding:.15em 0}
.cz-cite,.cz-sources{font-size:.84rem;color:var(--soft);line-height:1.5}.cz-cite{margin:2rem 0 0}.cz-sources{padding:.5rem clamp(0rem,4vw,2.75rem) 0}.cz-sources h2{font-size:.9rem;color:var(--ink);margin:1.2rem 0 .3rem}.cz-sources ul{padding-left:1.1rem;margin:0}.cz-solutions>h2{font-size:1.5rem;margin:2rem 0 1rem}.cz-ondemand{margin:0 0 1.25rem;padding:.75rem 1rem;border:1px dashed var(--line);border-radius:10px;color:var(--soft);font-size:.88rem;line-height:1.5;background:color-mix(in srgb,var(--card) 60%,transparent)}
.cz-bar{position:fixed;bottom:0;left:18rem;right:0;background:var(--bg);border-top:1px solid var(--line);padding:.7rem clamp(1rem,5vw,4.5rem)}.cz-bar>div{display:flex;gap:.8rem;align-items:center}.cz-bar output{flex:1;color:var(--soft);font-size:.92rem;font-variant-numeric:tabular-nums;text-align:center}.cz-bar button.cz-next{background:var(--accent);color:var(--on)}.cz-bar label{display:flex;gap:.5rem;align-items:center;font-size:.92rem;cursor:pointer}.cz-bar input{width:1.1rem;height:1.1rem;margin:0;accent-color:var(--ok)}
@media screen and (max-width:56rem){.cz-app{display:block}.cz-rail{position:static;height:auto;border-right:0;padding:1.25rem 1rem .25rem;gap:1rem}.cz-list{margin:0;display:flex;flex-wrap:wrap;gap:.5rem}.cz-list a{display:block;padding:0;background:none!important;box-shadow:none!important;border-radius:1.2rem}.cz-t,.cz-m{display:none}.cz-n{min-width:2.4rem;height:2.4rem;border-radius:1.2rem;font-size:.95rem}a[aria-current]>.cz-n{border-width:2px;box-shadow:0 0 0 2px var(--bg),0 0 0 4px var(--accent)}.cz-stage{padding:1rem 1rem 6rem}.cz-bar{left:0}.cz-timer{padding-block:.35rem}.cz-timer>span{font-size:1.25rem}}
@media screen and (max-width:34rem){body{font-size:1.02rem}.cz-word{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}.cz-bar button{min-width:3rem}}
@page{size:A4;margin:18mm 18mm 20mm;@bottom-center{content:counter(page) " / " counter(pages);font:9pt system-ui,sans-serif;color:#666}}
@media print{body{background:#fff;font-size:10.5pt;line-height:1.5}.cz-app{display:block}.cz-rail{position:static;height:auto;border:0;padding:0 0 8mm;overflow:visible}.cz-list,.cz-timer,.cz-mode,.cz-bar,.cz-ondemand{display:none!important}h1{font-size:18pt}.cz-stage{padding:0}.cz-col{max-width:none}.js .cz-item:not(.cz-on){display:block}
.cz-q,.cz-sol{background:none;border:0;border-radius:0;padding:0;margin:0 0 9mm}.cz-q{border-top:1.5pt solid var(--ink);padding-top:4mm;break-inside:avoid}.cz-solutions{break-before:page}.cz-solutions>h2{margin-top:0}.cz-sol>summary{padding:0 0 2mm;color:inherit}.cz-sol>summary::after{content:none!important}.cz-sol>.cz-body{padding:0}.cz-sources{padding:0;break-inside:avoid}
.cz-body,.cz-body table{overflow:visible}.cz-body ol>li{padding-block:.45rem}.cz-body ol>li::before{top:.42rem}.cz-body li ol>li::before{top:.2rem}.cz-body svg:not(.katex svg){padding:0}.cz-body pre{white-space:pre-wrap;overflow-wrap:anywhere;font-size:8.5pt;padding:3mm}h2,summary{break-after:avoid}.cz-body pre,.cz-body table,.cz-body li,.cz-body svg,.katex-display{break-inside:avoid}p{orphans:3;widows:3}}`;

/**
 * Everything dark mode changes, in a sheet of its own after CSS. Its `media`
 * alone decides whether it applies: SYSTEM_DARK in the file, "screen" or
 * "not all" once the student chooses. All three leave print light.
 */
const DARK_CSS = `:root{color-scheme:dark;--bg:#0f1420;--card:#171e2d;--ink:#e5e9f2;--soft:#9ba7bf;--line:#2b3549;--accent:#9db2ff;--tint:#222d4b;--on:#0f1420;--code:#10182a;--ok:#62d3a6}
.cz-mode>.cz-sun{display:grid}.cz-mode>.cz-moon{display:none}
.cz-body :is([style*="background"],[bgcolor]){color:#172033}.cz-body :is([style*="color"],[color]):not([style*="background"],[bgcolor],svg *,.katex *){color:inherit!important}.cz-body img{background:#fff}`;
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
const items=all(".cz-item"),links=all(".cz-list a"),solutions=document.querySelector(".cz-solutions"),clock=id("clock"),run=id("run"),done=id("done");
const key="colzes:"+location.pathname;let state={at:0,done:[],ms:0,running:false};
try{const saved=JSON.parse(sessionStorage.getItem(key));if(saved&&Array.isArray(saved.done))state={...state,...saved}}catch{}
const place=(end)=>{if(!solutions)return;all(".cz-sol").forEach(d=>(end?solutions:items[d.dataset.q-1]).append(d));solutions.hidden=!end};
let since=0;const elapsed=()=>state.ms+(since?Date.now()-since:0);
const save=()=>{try{sessionStorage.setItem(key,JSON.stringify({...state,ms:elapsed(),running:!!since}))}catch{}};
const two=(n)=>String(n).padStart(2,"0");
const tick=()=>{const s=Math.floor(elapsed()/1000);clock.textContent=Math.floor(s/3600)+":"+two(Math.floor(s/60)%60)+":"+two(s%60);run.textContent=since?run.dataset.pause:s?run.dataset.resume:run.dataset.start};
const toggle=()=>{if(since){state.ms=elapsed();since=0}else since=Date.now();tick();save()};
const reach=()=>all(".cz-on pre,.cz-on table,.cz-on .katex-display,.cz-on .cz-body").forEach(e=>{if(e.scrollWidth>e.clientWidth)e.tabIndex=0;else e.removeAttribute("tabindex")});
const show=(n,move)=>{state.at=Math.max(0,Math.min(items.length-1,n||0));const at=state.at;
items.forEach((e,k)=>e.classList.toggle("cz-on",k===at));
links.forEach((a,k)=>{if(k===at)a.setAttribute("aria-current","step");else a.removeAttribute("aria-current");a.classList.toggle("cz-done",!!state.done[k]);a.querySelector(".cz-vh").textContent=state.done[k]?", "+done.dataset.label:""});
done.checked=!!state.done[at];id("at").textContent=(at+1)+" / "+items.length;id("prev").setAttribute("aria-disabled",at===0);id("next").setAttribute("aria-disabled",at===items.length-1);
if(move){links[at].scrollIntoView({block:"nearest"});scrollTo(0,document.querySelector(".cz-stage").offsetTop)}reach();save()};
links.forEach((a,k)=>a.addEventListener("click",e=>{e.preventDefault();show(k,true)}));
const step=(by)=>{const to=state.at+by;if(to>=0&&to<items.length)show(to,true)};
id("prev").addEventListener("click",()=>step(-1));id("next").addEventListener("click",()=>step(1));
done.addEventListener("change",()=>{state.done[state.at]=done.checked;show(state.at)});run.addEventListener("click",toggle);
addEventListener("keydown",e=>{if(e.altKey||e.ctrlKey||e.metaKey||e.shiftKey||e.target.closest("input,[tabindex]"))return;if(e.key==="ArrowRight")step(1);if(e.key==="ArrowLeft")step(-1)});
document.addEventListener("toggle",reach,true);addEventListener("resize",reach);addEventListener("load",reach);addEventListener("pagehide",save);
let shut=[];addEventListener("beforeprint",()=>{place(true);shut=all("details:not([open])");shut.forEach(d=>{d.open=true})});
addEventListener("afterprint",()=>{shut.forEach(d=>{d.open=false});place(false)});
all(".cz-body ol").forEach(e=>{if(/^[AI]$/.test(e.getAttribute("type")||""))e.classList.add("cz-upper")});
all(".cz-sources a").forEach(a=>{a.target="_blank";a.rel="noopener"});
place(false);document.documentElement.classList.add("js");if(state.running)since=Date.now();show(state.at);tick();setInterval(()=>{if(since)tick()},500);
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
      (q, i) => `<div class="cz-item"><section class="cz-q" id="cz-q${i + 1}"><header><h2>${t.question} ${i + 1}</h2>${q.marks ? `<span class="cz-marks">${escape(q.marks)}</span>` : ""}</header>
<div class="cz-body">${q.html}</div>
<p class="cz-cite">${t.based}: ${q.sources.map((s) => cite(s, true)).join("; ")}</p></section></div>`,
    )
    .join("\n");
  const links = page.questions
    .map(
      (q, i) =>
        `<li><a href="#cz-q${i + 1}"><span class="cz-n">${i + 1}</span><span class="cz-t">${t.question} ${i + 1}</span>` +
        `<span class="cz-m">${escape(q.marks ?? "")}</span><span class="cz-vh"></span></a></li>`,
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
<link rel="stylesheet" href="${KATEX}/katex.min.css">
<script nonce="${nonce}" defer src="${KATEX}/katex.min.js"></script>
<script nonce="${nonce}" defer src="${KATEX}/contrib/auto-render.min.js"></script>
<script nonce="${nonce}">
addEventListener("DOMContentLoaded",()=>{if(window.renderMathInElement)renderMathInElement(document.body,{throwOnError:false,delimiters:[{left:"$$",right:"$$",display:true},{left:"\\\\[",right:"\\\\]",display:true},{left:"$",right:"$",display:false},{left:"\\\\(",right:"\\\\)",display:false}]})});
</script>
</head>
<body>
<div class="cz-app">
<div class="cz-rail">
<header><h1>${escape(page.title)}</h1><div class="cz-sub"><p class="cz-meta">${meta.join("")}</p>${modeButton(t)}</div></header>
<div class="cz-timer cz-js"><span id="cz-clock" role="timer" aria-label="${t.timer}">0:00:00</span><button type="button" id="cz-run" data-start="${t.start}" data-pause="${t.pause}" data-resume="${t.resume}">${t.start}</button></div>
<nav class="cz-js" aria-label="${t.question}"><ol class="cz-list">${links}</ol></nav>
</div>
<div class="cz-stage"><div class="cz-col">
<main>
${questions}
</main>
${solutions ? `<section class="cz-solutions"><h2>${t.solutions}</h2>\n${solutions}</section>` : onDemandNote}
<section class="cz-sources"><h2>${t.sources}</h2><ul>${sources.map((s) => `<li>${cite(s)}</li>`).join("")}</ul><p>${t.note}</p></section>
</div></div>
</div>
<div class="cz-bar cz-js"><div class="cz-col"><button type="button" id="cz-prev">← <span class="cz-word">${t.previous}</span></button><label><input type="checkbox" id="cz-done" data-label="${t.done}"> ${t.done}</label><output id="cz-at"></output><button type="button" id="cz-next" class="cz-next"><span class="cz-word">${t.next}</span> →</button></div></div>
<script nonce="${nonce}">${PAGE_JS}</script>
</body>
</html>
`;
}
