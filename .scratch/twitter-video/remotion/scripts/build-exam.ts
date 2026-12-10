/**
 * Builds the copyright-safe demo Practice Exam (EN + CA) with Colzes' real page
 * renderer (src/practice-exam-page.ts), then turns it into a template the
 * Remotion scenes can drive frame by frame.
 *
 * - Questions and solutions are 100% original problems written for the video.
 * - Citations are real CC0 UPCommons metadata for TERMOTÈCNIA (240171) Finals.
 * - KaTeX is rendered here (same KaTeX 0.16.11 as production), so the video
 *   never shows raw $...$ source.
 *
 * Run: npx tsx scripts/build-exam.ts
 */
import { writeFileSync } from "node:fs";
import katex from "katex";
import { renderPracticeExam, type PageLanguage } from "../../../../src/practice-exam-page.ts";

const tex = (html: string) =>
  html
    .replace(/\$\$([\s\S]+?)\$\$/g, (_, t) => katex.renderToString(t, { displayMode: true, throwOnError: true }))
    .replace(/\$([^$]+?)\$/g, (_, t) => katex.renderToString(t, { throwOnError: true }));

// Real public metadata (seed/seed.sql, Subject 240171). The 2026 title is stored
// as "TERMOTÈCNIA ( Examen final 1r quadrimestre)"; the stray space is dropped.
const SRC = {
  y2026: { title: "TERMOTÈCNIA (Examen final 1r quadrimestre)", year: 2026, uri: "https://hdl.handle.net/2117/463523" },
  y2023: { title: "TERMOTÈCNIA (Examen final 1r quadrimestre)", year: 2023, uri: "https://hdl.handle.net/2117/382180" },
  y2022: { title: "TERMOTÈCNIA (Examen final 1r quadrimestre)", year: 2022, uri: "https://hdl.handle.net/2117/368029" },
};

const wall = (l: { gas: string; air: string; a: string; b: string; c: string }) => `<svg viewBox="0 0 520 236" width="520" height="236" xmlns="http://www.w3.org/2000/svg" font-family="National Park Variable, National Park, sans-serif" font-size="15">
<defs><pattern id="h1" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="8" stroke="#1a1a1a" stroke-width="1"/></pattern>
<pattern id="h2" width="5" height="5" patternUnits="userSpaceOnUse"><circle cx="2.5" cy="2.5" r="0.9" fill="#1a1a1a"/></pattern></defs>
<g transform="translate(0 26)"><rect x="150" y="20" width="110" height="150" fill="url(#h1)" stroke="#1a1a1a" stroke-width="1.5"/>
<rect x="260" y="20" width="70" height="150" fill="url(#h2)" stroke="#1a1a1a" stroke-width="1.5"/>
<rect x="330" y="20" width="12" height="150" fill="#1a1a1a"/>
<text x="205" y="192" text-anchor="middle">${l.a}</text><text x="295" y="192" text-anchor="middle">${l.b}</text><text x="352" y="192" text-anchor="start">${l.c}</text>
<text x="70" y="88" text-anchor="middle">${l.gas}</text><text x="70" y="110" text-anchor="middle">900 °C</text>
<text x="440" y="88" text-anchor="middle">${l.air}</text><text x="440" y="110" text-anchor="middle">25 °C</text>
<path d="M30 130h90M110 124l10 6-10 6M380 130h90M460 124l10 6-10 6" stroke="#c5381c" stroke-width="2" fill="none"/>
<path d="M260 4v12M336 4v12" stroke="#1a1a1a" stroke-width="1"/></g>
<text x="260" y="18" text-anchor="middle" font-size="15">T₁</text><text x="336" y="18" text-anchor="middle" font-size="15">T₂</text>
</svg>`;

interface Copy {
  title: string;
  info: string;
  marks: [string, string, string];
  q1: string;
  q2: string;
  q3: string;
  sol1: string;
}

const COPY: Record<"en" | "ca", Copy> = {
  en: {
    title: "Termotècnia · Final Practice Exam",
    info: "ETSEIB · 3 questions · 2 h",
    marks: ["3.5 points", "3.5 points", "3 points"],
    q1: `<p>A furnace wall is made of three layers in series: firebrick ($L_1 = 0.20$ m, $k_1 = 1.2$ W/m·K), insulating brick ($L_2 = 0.10$ m, $k_2 = 0.15$ W/m·K) and a steel plate ($L_3 = 0.01$ m, $k_3 = 45$ W/m·K). Inside gas: $T_{\\infty,i} = 900$ °C, $h_i = 40$ W/m²K. Outside air: $25$ °C, $h_o = 10$ W/m²K.</p>
${wall({ gas: "Gas", air: "Air", a: "Firebrick", b: "Insulation", c: "Steel" })}
<ol type="a"><li>Draw the thermal resistance network and find $R_{tot}''$.</li><li>Find the steady heat flux $q''$.</li><li>Find the interface temperatures $T_1$ and $T_2$.</li></ol>`,
    q2: `<p>A counterflow heat exchanger cools hot oil with water. The overall conductance is $UA = 3500$ W/K.</p>
<table><thead><tr><th>Fluid</th><th>ṁ (kg/s)</th><th>c<sub>p</sub> (J/kg·K)</th><th>T<sub>in</sub> (°C)</th></tr></thead><tbody><tr><td>Oil</td><td>2.0</td><td>2100</td><td>160</td></tr><tr><td>Water</td><td>1.5</td><td>4180</td><td>20</td></tr></tbody></table>
<ol type="a"><li>Find $C_{min}$, $C_r$ and $\\mathrm{NTU}$.</li><li>Find the effectiveness $\\varepsilon$ for counterflow.</li><li>Find $\\dot Q$ and both outlet temperatures.</li></ol>`,
    q3: `<p>A simple Rankine cycle runs between $p_{high} = 8$ MPa and $p_{low} = 10$ kPa, with steam at $480$ °C entering the turbine.</p>
<ol type="a"><li>Sketch the cycle on a $T$–$s$ diagram.</li><li>Find the net specific work $w_{net}$ and the thermal efficiency $\\eta_{th}$.</li></ol>`,
    sol1: `<ol type="a"><li>Five resistances in series, per unit area: $$R_{tot}'' = \\frac{1}{h_i} + \\frac{L_1}{k_1} + \\frac{L_2}{k_2} + \\frac{L_3}{k_3} + \\frac{1}{h_o} = 0.959\\ \\mathrm{m^2K/W}$$</li>
<li>$$q'' = \\frac{T_{\\infty,i} - T_{\\infty,o}}{R_{tot}''} = \\frac{875}{0.959} \\approx 913\\ \\mathrm{W/m^2}$$</li>
<li>$$T_1 = T_{\\infty,i} - q''\\left(\\tfrac{1}{h_i} + \\tfrac{L_1}{k_1}\\right) \\approx 725\\ \\text{°C}, \\qquad T_2 = T_{\\infty,o} + q''\\left(\\tfrac{L_3}{k_3} + \\tfrac{1}{h_o}\\right) \\approx 116\\ \\text{°C}$$</li></ol>`,
  },
  ca: {
    title: "Termotècnia · Examen de pràctica (final)",
    info: "ETSEIB · 3 preguntes · 2 h",
    marks: ["3,5 punts", "3,5 punts", "3 punts"],
    q1: `<p>La paret d'un forn té tres capes en sèrie: maó refractari ($L_1 = 0{,}20$ m, $k_1 = 1{,}2$ W/m·K), maó aïllant ($L_2 = 0{,}10$ m, $k_2 = 0{,}15$ W/m·K) i una placa d'acer ($L_3 = 0{,}01$ m, $k_3 = 45$ W/m·K). Gas interior: $T_{\\infty,i} = 900$ °C, $h_i = 40$ W/m²K. Aire exterior: $25$ °C, $h_o = 10$ W/m²K.</p>
${wall({ gas: "Gas", air: "Aire", a: "Refractari", b: "Aïllant", c: "Acer" })}
<ol type="a"><li>Dibuixa el circuit de resistències tèrmiques i calcula $R_{tot}''$.</li><li>Calcula el flux de calor estacionari $q''$.</li><li>Calcula les temperatures d'interfície $T_1$ i $T_2$.</li></ol>`,
    q2: `<p>Un bescanviador en contracorrent refreda oli calent amb aigua. La conductància global és $UA = 3500$ W/K.</p>
<table><thead><tr><th>Fluid</th><th>ṁ (kg/s)</th><th>c<sub>p</sub> (J/kg·K)</th><th>T<sub>ent</sub> (°C)</th></tr></thead><tbody><tr><td>Oli</td><td>2,0</td><td>2100</td><td>160</td></tr><tr><td>Aigua</td><td>1,5</td><td>4180</td><td>20</td></tr></tbody></table>
<ol type="a"><li>Calcula $C_{min}$, $C_r$ i $\\mathrm{NTU}$.</li><li>Calcula l'eficàcia $\\varepsilon$ en contracorrent.</li><li>Calcula $\\dot Q$ i les dues temperatures de sortida.</li></ol>`,
    q3: `<p>Un cicle Rankine simple treballa entre $p_{alta} = 8$ MPa i $p_{baixa} = 10$ kPa, amb vapor a $480$ °C a l'entrada de la turbina.</p>
<ol type="a"><li>Dibuixa el cicle en un diagrama $T$–$s$.</li><li>Calcula el treball net específic $w_{net}$ i el rendiment tèrmic $\\eta_{th}$.</li></ol>`,
    sol1: `<ol type="a"><li>Cinc resistències en sèrie, per unitat d'àrea: $$R_{tot}'' = \\frac{1}{h_i} + \\frac{L_1}{k_1} + \\frac{L_2}{k_2} + \\frac{L_3}{k_3} + \\frac{1}{h_o} = 0{,}959\\ \\mathrm{m^2K/W}$$</li>
<li>$$q'' = \\frac{T_{\\infty,i} - T_{\\infty,o}}{R_{tot}''} = \\frac{875}{0{,}959} \\approx 913\\ \\mathrm{W/m^2}$$</li>
<li>$$T_1 = T_{\\infty,i} - q''\\left(\\tfrac{1}{h_i} + \\tfrac{L_1}{k_1}\\right) \\approx 725\\ \\text{°C}, \\qquad T_2 = T_{\\infty,o} + q''\\left(\\tfrac{L_3}{k_3} + \\tfrac{1}{h_o}\\right) \\approx 116\\ \\text{°C}$$</li></ol>`,
  },
};

const out: Record<string, unknown> = {};
for (const language of ["en", "ca"] as const satisfies readonly PageLanguage[]) {
  const c = COPY[language];
  const html = renderPracticeExam({
    title: c.title,
    subjectCode: "240171",
    info: c.info,
    language,
    date: "2026-12-10",
    questions: [
      { html: tex(c.q1), marks: c.marks[0], sources: [SRC.y2026] },
      { html: tex(c.q2), marks: c.marks[1], sources: [SRC.y2023] },
      { html: tex(c.q3), marks: c.marks[2], sources: [SRC.y2022] },
    ],
  });
  writeFileSync(`../demo-practice-exam-${language}.html`, html); // reference copy (needs the CDN to look right)

  const styles = [...html.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map((m) => m[1]);
  let css = styles[0];
  css = css.slice(0, css.indexOf("@media print"));
  css = css
    .replace(/@font-face\{[^}]*\}/, "")
    .replace(/@page\{[^{]*\{[^}]*\}\}/, "")
    .replace('--sans:"National Park",', '--sans:"National Park Variable","National Park",')
    .replace(/:root\{/g, ".czr{")
    .replace(/html:not\(/g, ".czr:not(")
    .replace(/(^|[}\n])html\{/g, "$1.czr{")
    .replace(/(^|[}\n])body\{/g, "$1.czr{")
    .replace(/body::before/g, ".czr::before")
    .replace(/\.js \.cz-item/g, ".czr.js .cz-item");
  const dark = styles[1]
    .replace(":root{", ".czr.dark{")
    .replace(/(^|\}|\n)(\.cz-)/g, "$1.czr.dark $2");

  const t = language === "en" ? { start: "Start", solution: "Solution", loading: "Preparing solutions…" } : { start: "Comença", solution: "Solució", loading: "Preparant les solucions…" };
  let body = html.slice(html.indexOf("<body>") + 6, html.lastIndexOf("<script nonce"));
  let i = 0;
  body = body.replace(/<div class="cz-item">/g, () => `<div class="cz-item{{ON${++i}}}">`);
  i = 0;
  body = body.replace(/<\/section><\/div>/g, () => `</section>{{SOL${++i}}}</div>`);
  body = body.replace(/<li><a href="#cz-q(\d)">/g, (_, n) => `<li><a href="#cz-q${n}"{{LINK${n}}}>`);
  body = body.replace(/(<span id="cz-clock"[^>]*>)0:00:00(<\/span>)/, "$1{{CLOCK}}$2");
  body = body.replace(new RegExp(`(<button type="button" id="cz-run"[^>]*>)${t.start}(</button>)`), "$1{{RUN}}$2");
  body = body.replace('id="cz-done"', 'id="cz-done"{{CHECKED}}');
  body = body.replace('<output id="cz-at"></output>', '<output id="cz-at">{{AT}}</output>');
  body = body.replace('id="cz-prev"', 'id="cz-prev" aria-disabled="{{PREVDIS}}"');
  body = body.replace('id="cz-next"', 'id="cz-next" aria-disabled="{{NEXTDIS}}"');
  body = body.replace('<div class="cz-stage">', '<div class="cz-stage" style="{{STAGE}}">');
  for (const token of ["ON1", "SOL1", "LINK1", "CLOCK", "RUN", "CHECKED", "AT", "PREVDIS", "STAGE"]) {
    if (!body.includes(`{{${token}}}`)) throw new Error(`token ${token} missing (${language})`);
  }
  out[language] = { css, dark, body, sol1: tex(c.sol1), solutionLabel: t.solution, loading: t.loading };
}
writeFileSync("src/exam-data.json", JSON.stringify(out));
console.log("ok");
