import "katex/dist/katex.min.css";
import React, { useLayoutEffect, useMemo, useRef, useState } from "react";
import { AbsoluteFill, interpolate, useCurrentFrame } from "remotion";
import { Copy, Lang } from "../copy";
import data from "../exam-data.json";
import { DARK, EASE, EXAM_BEAT4, LIGHT, SANS } from "../theme";
import { ease } from "../ui";

/** The Practice Exam page is laid out in a 1200×675 viewport and filmed by a camera. */
const VW = 1200;
const VH = 599;
/** Caption bar on top (120 px + 2 px rule); the browser viewport fills the rest. */
const BAR_H = 122;
const VIEW_H = 1080 - BAR_H;

type Cam = { f: number; cx: number; cy: number; s: number };
const FULL = { cx: VW / 2, cy: VH / 2, s: 1920 / VW };
const PUSH = { cx: 890, cy: 449, s: 3.2 };
const CAMERA: Cam[] = [
  { f: 0, ...FULL },
  { f: 170, ...FULL },
  { f: 215, ...PUSH },
  { f: 355, ...PUSH },
  { f: 405, ...FULL },
];

// Clicks (frames of this scene).
const CLICK = { run: 220, done: 280, next: 335, rail1: 510, sol: 590, mode: 768 };
const SOL_ARRIVES = 650;

/** Scroll of the sheet, in page px. */
const SCROLL1 = 211;
const SCROLL2 = 291;
const SCROLL3 = 601;

const camAt = (f: number) => {
  let i = 0;
  while (i < CAMERA.length - 1 && CAMERA[i + 1].f <= f) i++;
  const a = CAMERA[i];
  const b = CAMERA[Math.min(i + 1, CAMERA.length - 1)];
  if (a === b || f <= a.f) return a;
  const t = interpolate(f, [a.f, b.f], [0, 1], { easing: EASE, extrapolateRight: "clamp" });
  return { f, cx: a.cx + (b.cx - a.cx) * t, cy: a.cy + (b.cy - a.cy) * t, s: a.s + (b.s - a.s) * t };
};

const scrollAt = (f: number) => {
  if (f < CLICK.next) return ease(f, 90, 165, 0, SCROLL1);
  if (f < CLICK.rail1) return 0;
  if (f < SOL_ARRIVES) return ease(f, 522, 570, 0, SCROLL2);
  return ease(f, SOL_ARRIVES + 4, SOL_ARRIVES + 60, SCROLL2, SCROLL3);
};

type Box = { x: number; y: number; w: number; h: number };
const TARGETS = {
  run: "#cz-run",
  done: ".cz-bar label",
  next: "#cz-next",
  rail1: ".cz-list li:nth-child(1) a",
  sol: ".cz-sol>summary",
  mode: "#cz-mode",
};
type Target = keyof typeof TARGETS | "start";
const MOVES: { from: number; to: number; target: Target }[] = [
  { from: 190, to: 216, target: "run" },
  { from: 240, to: 276, target: "done" },
  { from: 296, to: 331, target: "next" },
  { from: 482, to: 506, target: "rail1" },
  { from: 560, to: 586, target: "sol" },
  { from: 732, to: 764, target: "mode" },
];

const two = (n: number) => String(n).padStart(2, "0");

export const Exam: React.FC<{ lang: Lang; c: Copy["exam"] }> = ({ lang, c }) => {
  const f = useCurrentFrame();
  const d = (data as Record<Lang, { css: string; dark: string; body: string; sol1: string; solutionLabel: string; loading: string }>)[lang];
  const labels = lang === "en" ? { pause: "Pause", done: "Done" } : { pause: "Pausa", done: "Feta" };
  const dark = f >= CLICK.mode;
  const p = dark ? DARK : LIGHT;

  // ---- page state ---------------------------------------------------------
  const started = f >= CLICK.run;
  const secs = started ? Math.floor((f - CLICK.run) / 60) : 0;
  const at = f < CLICK.next ? 0 : f < CLICK.rail1 ? 1 : 0;
  const done = [f >= CLICK.done, false, false];
  const solOpen = f >= CLICK.sol;
  const solIn = f >= SOL_ARRIVES;
  const pulse = 0.35 + 0.65 * (0.5 + 0.5 * Math.cos(((f - CLICK.sol) / 26) * Math.PI * 2));
  const solBody = solIn
    ? `<div class="cz-body" style="max-height:${interpolate(f, [SOL_ARRIVES, SOL_ARRIVES + 50], [72, 720], { easing: EASE, extrapolateRight: "clamp" })}px"><div style="opacity:${ease(f, SOL_ARRIVES, SOL_ARRIVES + 18)}">${d.sol1}</div></div>`
    : `<div class="cz-body"><p class="cz-sol-status"><span style="display:inline-block;width:.6rem;height:.6rem;margin-right:.7rem;background:var(--accent);opacity:${pulse.toFixed(3)}"></span>${d.loading}</p></div>`;
  const sol = `<details class="cz-sol${solIn ? "" : " cz-sol-live"}" data-q="1"${solOpen ? " open" : ""}><summary>${d.solutionLabel} 1</summary>${solBody}</details>`;

  const html = d.body
    .replace(/\{\{ON(\d)\}\}/g, (_, n) => (Number(n) - 1 === at ? " cz-on" : ""))
    .replace(/\{\{SOL(\d)\}\}/g, (_, n) => (n === "1" ? sol : ""))
    .replace(/\{\{LINK(\d)\}\}/g, (_, n) => {
      const k = Number(n) - 1;
      return `${k === at ? ' aria-current="step"' : ""}${done[k] ? ' class="cz-done"' : ""}`;
    })
    .replace("{{CLOCK}}", `0:${two(Math.floor(secs / 60))}:${two(secs % 60)}`)
    .replace("{{RUN}}", started ? labels.pause : lang === "en" ? "Start" : "Comença")
    .replace("{{CHECKED}}", done[at] ? " checked" : "")
    .replace("{{AT}}", `${at + 1} / 3`)
    .replace("{{PREVDIS}}", String(at === 0))
    .replace("{{NEXTDIS}}", String(at + 1 === 3))
    .replace("{{STAGE}}", `transform:translateY(${-scrollAt(f)}px)`);

  // ---- camera -------------------------------------------------------------
  const cam = camAt(f);
  const tx = 960 - cam.cx * cam.s;
  const ty = VIEW_H / 2 - cam.cy * cam.s;

  // ---- measure click targets (page px) -----------------------------------
  const ref = useRef<HTMLDivElement>(null);
  const [boxes, setBoxes] = useState<Record<string, Box>>({});
  useLayoutEffect(() => {
    const root = ref.current;
    if (!root) return;
    const r = root.getBoundingClientRect();
    const k = r.width / VW;
    const next: Record<string, Box> = {};
    for (const [name, sel] of Object.entries(TARGETS)) {
      const el = root.querySelector(sel);
      if (!el) continue;
      const b = el.getBoundingClientRect();
      next[name] = { x: (b.left - r.left) / k, y: (b.top - r.top) / k, w: b.width / k, h: b.height / k };
    }
    if (JSON.stringify(next) !== JSON.stringify(boxes)) setBoxes(next);
  });
  const point = (t: Target): [number, number] => {
    if (t === "start") return [760, 470];
    const b = boxes[t];
    if (!b) return [VW / 2, VH / 2];
    if (t === "sol") return [b.x + Math.min(150, b.w / 3), b.y + b.h / 2];
    if (t === "done") return [b.x + b.w * 0.32, b.y + b.h / 2];
    return [b.x + b.w / 2, b.y + b.h / 2];
  };
  let cursor: [number, number] = point("start");
  let prev: Target = "start";
  for (const m of MOVES) {
    if (f < m.from) break;
    const t = interpolate(f, [m.from, m.to], [0, 1], { easing: EASE, extrapolateRight: "clamp" });
    const a = point(prev);
    const b = point(m.target);
    cursor = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    prev = m.target;
  }
  const showCursor = f >= 176;
  const sx = tx + cursor[0] * cam.s;
  const sy = ty + cursor[1] * cam.s;
  const lastClick = Object.values(CLICK).filter((c) => c <= f).pop();
  const ring = lastClick === undefined ? 1 : ease(f, lastClick, lastClick + 16);
  const pressed = lastClick !== undefined && f - lastClick < 5;

  const css = useMemo(
    () =>
      d.css +
      d.dark +
      `.czr{position:absolute;left:0;top:0;width:${VW}px;height:${VH}px;overflow:hidden;transform-origin:0 0}
.czr .cz-fade{position:absolute;left:calc(var(--f) + var(--zone) + 2px);right:calc(var(--f) + 2px);bottom:calc(var(--f) + var(--block));height:3.2rem;background:linear-gradient(to bottom,transparent,var(--bg) 75%);z-index:2;pointer-events:none}`,
    [d],
  );

  const beat5 = f >= EXAM_BEAT4;
  return (
    <AbsoluteFill style={{ background: p.bg, overflow: "hidden" }}>
      <style>{css}</style>
      <CaptionBar dark={dark} head={beat5 ? c.head5 : c.head4} sub={beat5 ? c.sub5 : c.sub4} at={beat5 ? EXAM_BEAT4 : 0} />
      <div style={{ position: "absolute", left: 0, top: BAR_H, width: 1920, height: VIEW_H, overflow: "hidden" }}>
      <div
        ref={ref}
        className={`czr js cz-modes${dark ? " dark" : ""}`}
        style={{ transform: `translate(${tx}px, ${ty}px) scale(${cam.s})` }}
        dangerouslySetInnerHTML={{ __html: html + '<div class="cz-fade"></div>' }}
      />
      {showCursor && (
        <>
          {lastClick !== undefined && ring < 1 && (
            <div
              style={{
                position: "absolute",
                left: sx - 34 * ring,
                top: sy - 34 * ring,
                width: 68 * ring,
                height: 68 * ring,
                borderRadius: "50%",
                border: `3px solid ${p.accent}`,
                opacity: 1 - ring,
              }}
            />
          )}
          <svg
            width={52}
            height={73}
            viewBox="0 0 20 28"
            style={{ position: "absolute", left: sx - 2, top: sy - 2, transform: `scale(${pressed ? 0.88 : 1})`, transformOrigin: "2px 2px" }}
          >
            <path d="M2 2v20l5.2-4.6 3.4 8 3.6-1.6-3.4-7.8H18z" fill="#181817" stroke="#ffffff" strokeWidth={1.6} strokeLinejoin="round" />
          </svg>
        </>
      )}
      </div>
    </AbsoluteFill>
  );
};

/** Caption bar: 120 px band above the browser viewport, closed by a 2 px rule. */
const CaptionBar: React.FC<{ dark: boolean; head: string; sub: string; at: number }> = ({ dark, head, sub, at }) => {
  const f = useCurrentFrame();
  const t = ease(f, at, at + 16);
  const p = dark ? DARK : LIGHT;
  return (
    <div
      style={{
        position: "absolute",
        left: 0,
        top: 0,
        width: 1920,
        height: BAR_H,
        boxSizing: "border-box",
        borderBottom: `2px solid ${p.rule}`,
        background: p.bg,
        fontFamily: SANS,
        display: "flex",
        alignItems: "center",
        gap: 28,
        padding: "0 72px",
      }}
    >
      <div style={{ width: 8, alignSelf: "stretch", margin: "22px 0", background: p.accent }} />
      <div style={{ clipPath: `inset(0 ${(1 - t) * 100}% 0 0)` }}>
        <div style={{ fontSize: 50, fontWeight: 700, lineHeight: 1.05, color: p.ink, whiteSpace: "nowrap" }}>{head}</div>
        <div style={{ fontSize: 31, fontWeight: 450, lineHeight: 1.25, marginTop: 4, color: p.soft, whiteSpace: "nowrap" }}>{sub}</div>
      </div>
    </div>
  );
};
