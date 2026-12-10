import React from "react";
import { AbsoluteFill, interpolate, useCurrentFrame } from "remotion";
import { Copy } from "../copy";
import { EASE, LIGHT, MONO, SANS } from "../theme";
import { Caption, DraftFrame, ease } from "../ui";

const SCHOOLS = ["ESEIAAT", "FIB", "ETSEIB", "FME", "EPSEVG", "ETSETB", "EPSEB", "EEBE"];
const p = LIGHT;
const CUT = 150;

const fmt = (n: number, sep: string) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, sep);

export const Hook: React.FC<{ c: Copy["hook"] }> = ({ c }) => {
  const f = useCurrentFrame();
  return (
    <AbsoluteFill style={{ background: p.bg }}>
      <DraftFrame p={p} draw={8} />
      {f < CUT ? <Counter c={c} /> : <Pdfs c={c} />}
    </AbsoluteFill>
  );
};

const Counter: React.FC<{ c: Copy["hook"] }> = ({ c }) => {
  const f = useCurrentFrame();
  const n = Math.round(interpolate(f, [2, 78], [0, c.count], { easing: EASE, extrapolateLeft: "clamp", extrapolateRight: "clamp" }));
  const l2 = ease(f, 72, 88);
  return (
    <AbsoluteFill style={{ padding: "120px 128px", fontFamily: SANS }}>
      <div style={{ display: "flex", alignItems: "baseline", gap: 40, flexWrap: "wrap" }}>
        <span
          style={{
            fontSize: 250,
            fontWeight: 700,
            lineHeight: 1,
            letterSpacing: "-0.03em",
            fontVariantNumeric: "tabular-nums",
            color: p.ink,
          }}
        >
          {fmt(n, c.sep)}
        </span>
      </div>
      <div style={{ fontSize: 84, fontWeight: 700, color: p.ink, marginTop: 8, lineHeight: 1.05 }}>{c.countLabel}</div>
      <div
        style={{
          fontSize: 84,
          fontWeight: 700,
          color: p.accent,
          marginTop: 10,
          lineHeight: 1.05,
          opacity: l2 > 0 ? 1 : 0,
          clipPath: `inset(0 ${(1 - l2) * 100}% 0 0)`,
        }}
      >
        {c.line2}
      </div>
      <SchoolStrip />
    </AbsoluteFill>
  );
};

const SchoolStrip: React.FC = () => {
  const f = useCurrentFrame();
  const rule = ease(f, 14, 34);
  return (
    <div style={{ position: "absolute", left: 128, right: 128, bottom: 120 }}>
      <div style={{ height: 2, width: `${rule * 100}%`, background: p.rule }} />
      <div style={{ display: "flex" }}>
        {SCHOOLS.map((s, i) => {
          const at = 24 + i * 9;
          const on = f >= at && f < at + 12;
          const shown = f >= at;
          return (
            <div
              key={s}
              style={{
                flex: "1 1 0",
                minWidth: 0,
                textAlign: "center",
                padding: "22px 0",
                borderLeft: i && shown ? `1px solid ${p.rule}` : "1px solid transparent",
                fontFamily: MONO,
                fontWeight: 700,
                fontSize: 36,
                background: on ? p.ink : "transparent",
                color: on ? p.bg : p.ink,
                opacity: shown ? 1 : 0,
              }}
            >
              {s}
            </div>
          );
        })}
      </div>
      <div style={{ height: 2, width: `${rule * 100}%`, background: p.rule }} />
    </div>
  );
};

const CARDS = [
  [-330, -60, -14],
  [-190, 40, 9],
  [-60, -90, -5],
  [70, 30, 12],
  [210, -50, -10],
  [330, 50, 7],
  [-260, 80, 4],
  [150, 90, -7],
  [0, 0, 2],
];

const Pdfs: React.FC<{ c: Copy["hook"] }> = ({ c }) => {
  const f = useCurrentFrame() - CUT;
  const k = ease(f, 26, 52); // collapse into the vermilion rule
  return (
    <AbsoluteFill style={{ fontFamily: SANS }}>
      <div style={{ position: "absolute", left: 960, top: 360 }}>
        {CARDS.map(([x, y, r], i) => {
          const drop = ease(f, i * 2, i * 2 + 10);
          const w = interpolate(k, [0, 1], [210, 1000]);
          const h = interpolate(k, [0, 1], [270, 8]);
          const collapsed = k > 0.6;
          const last = i === CARDS.length - 1;
          return (
            <div
              key={i}
              style={{
                position: "absolute",
                width: w,
                height: h,
                left: -w / 2 + x * (1 - k),
                top: -h / 2 + y * (1 - k) - (1 - drop) * 40,
                transform: `rotate(${(r + (1 - drop) * r) * (1 - k)}deg)`,
                background: collapsed ? p.accent : p.bg,
                border: collapsed ? "none" : `2px solid ${k > 0.25 ? p.accent : p.ink}`,
                boxSizing: "border-box",
                overflow: "hidden",
                opacity: f < i * 2 ? 0 : collapsed && !last ? 0 : 1,
              }}
            >
              {!collapsed && (
                <div style={{ padding: 18, opacity: Math.max(0, 1 - k * 2) }}>
                  <div style={{ display: "flex", justifyContent: "space-between" }}>
                    <span style={{ fontFamily: MONO, fontWeight: 700, fontSize: 32, color: p.ink }}>PDF</span>
                    <span style={{ width: 34, height: 34, borderLeft: `2px solid ${p.ink}`, borderBottom: `2px solid ${p.ink}` }} />
                  </div>
                  {[0, 1, 2, 3, 4].map((j) => (
                    <div key={j} style={{ height: 0, borderTop: `2px solid ${p.line}`, marginTop: 22, width: `${92 - j * 13}%` }} />
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>
      <div style={{ position: "absolute", left: 0, right: 0, top: 540, display: "flex", justifyContent: "center" }}>
        <Caption p={p} head={c.question} at={CUT + 46} headSize={88} align="center" />
      </div>
    </AbsoluteFill>
  );
};
