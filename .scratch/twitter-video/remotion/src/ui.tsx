import React from "react";
import { Img, interpolate, useCurrentFrame } from "remotion";
import icon from "../../../../assets/icon.svg";
import { EASE, MONO, Palette, SANS } from "./theme";

/** Pen tick from the Practice Exam page (the "Done" mark). */
export const TICK = "M4.5 13.5c1.8 1.2 3.4 3.2 4.6 5.6C11.5 13 15 8.2 20.5 4";

export const ease = (f: number, from: number, to: number, a = 0, b = 1) =>
  interpolate(f, [from, to], [a, b], { easing: EASE, extrapolateLeft: "clamp", extrapolateRight: "clamp" });

/** 2px drafting frame. Draws in clockwise over `draw` frames (0 = snaps). */
export const DraftFrame: React.FC<{ p: Palette; inset?: number; start?: number; draw?: number }> = ({
  p,
  inset = 32,
  start = 0,
  draw = 0,
}) => {
  const f = useCurrentFrame();
  const w = 1920 - inset * 2;
  const h = 1080 - inset * 2;
  const len = 2 * (w + h);
  const t = draw === 0 ? (f >= start ? 1 : 0) : ease(f, start, start + draw);
  return (
    <svg width={1920} height={1080} style={{ position: "absolute", inset: 0 }}>
      <rect
        x={inset}
        y={inset}
        width={w}
        height={h}
        fill="none"
        stroke={p.rule}
        strokeWidth={2}
        strokeDasharray={len}
        strokeDashoffset={len * (1 - t)}
      />
      {/* Registration ticks at the frame's mid-points, like a drawing sheet. */}
      {t > 0.98 &&
        [
          [960, inset, 960, inset + 14],
          [960, 1080 - inset, 960, 1080 - inset - 14],
          [inset, 540, inset + 14, 540],
          [1920 - inset, 540, 1920 - inset - 14, 540],
        ].map(([x1, y1, x2, y2], i) => <line key={i} x1={x1} y1={y1} x2={x2} y2={y2} stroke={p.rule} strokeWidth={1} />)}
    </svg>
  );
};

/** COLZES typographic wordmark in a 2px drafting rectangle with a vermilion tick. */
export const Wordmark: React.FC<{ p: Palette; size: number; accent?: string }> = ({ p, size, accent }) => (
  <div
    style={{
      position: "relative",
      display: "inline-block",
      border: `${Math.max(2, Math.round(size / 60))}px solid ${p.ink}`,
      padding: `${size * 0.16}px ${size * 0.34}px ${size * 0.12}px`,
      fontFamily: SANS,
      fontWeight: 700,
      fontSize: size,
      lineHeight: 1,
      letterSpacing: "0.06em",
      color: p.ink,
    }}
  >
    COLZES
    <svg
      viewBox="0 0 24 24"
      style={{ position: "absolute", width: size * 0.42, height: size * 0.42, right: -size * 0.2, top: -size * 0.24 }}
    >
      <path d={TICK} fill="none" stroke={accent ?? p.accent} strokeWidth={3} strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  </div>
);

/** Headline + sub caption that snaps in from 14px below. */
export const Caption: React.FC<{
  p: Palette;
  head: string;
  sub?: string;
  at?: number;
  headSize?: number;
  subSize?: number;
  align?: "left" | "center";
  maxWidth?: number;
}> = ({ p, head, sub, at = 0, headSize = 80, subSize = 44, align = "left", maxWidth = 1700 }) => {
  const f = useCurrentFrame();
  const t = ease(f, at, at + 16);
  const t2 = ease(f, at + 6, at + 22);
  return (
    <div style={{ fontFamily: SANS, textAlign: align, maxWidth }}>
      <div
        style={{
          fontSize: headSize,
          fontWeight: 700,
          lineHeight: 1.08,
          letterSpacing: "-0.01em",
          color: p.ink,
          opacity: t > 0 ? 1 : 0,
          transform: `translateY(${(1 - t) * 14}px)`,
          clipPath: `inset(0 ${(1 - t) * 100}% -20% 0)`,
        }}
      >
        {head}
      </div>
      {sub && (
        <div
          style={{
            marginTop: 14,
            fontSize: subSize,
            fontWeight: 450,
            lineHeight: 1.25,
            color: p.soft,
            opacity: t2,
            transform: `translateY(${(1 - t2) * 10}px)`,
          }}
        >
          {sub}
        </div>
      )}
    </div>
  );
};

export const Mono: React.FC<React.PropsWithChildren<{ size: number; color: string; style?: React.CSSProperties }>> = ({
  size,
  color,
  style,
  children,
}) => (
  <span style={{ fontFamily: MONO, fontSize: size, color, fontVariantNumeric: "tabular-nums", ...style }}>{children}</span>
);

/** Typed text: `chars` per frame from `at`, with a block caret. */
export const typed = (text: string, f: number, at: number, perFrame: number) =>
  text.slice(0, Math.max(0, Math.min(text.length, Math.floor((f - at) * perFrame))));

export const Caret: React.FC<{ color: string; h: number; on?: boolean }> = ({ color, h, on = true }) => {
  const f = useCurrentFrame();
  const visible = on && Math.floor(f / 18) % 2 === 0;
  return (
    <span
      style={{
        display: "inline-block",
        width: h * 0.5,
        height: h,
        marginLeft: 4,
        verticalAlign: "-0.15em",
        background: visible ? color : "transparent",
      }}
    />
  );
};

/** Official Colzes icon (assets/icon.svg) paired with the COLZES wordmark. */
export const Logo: React.FC<{ p: Palette; size: number }> = ({ p, size }) => (
  <div style={{ display: "inline-flex", alignItems: "center", gap: size * 0.32 }}>
    <Img src={icon} style={{ width: size * 1.25, height: size * 1.25, display: "block" }} />
    <span
      style={{
        fontFamily: SANS,
        fontWeight: 700,
        fontSize: size,
        lineHeight: 1,
        letterSpacing: "0.06em",
        color: p.ink,
      }}
    >
      COLZES
    </span>
  </div>
);
