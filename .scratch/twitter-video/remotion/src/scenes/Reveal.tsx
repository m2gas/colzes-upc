import React from "react";
import { AbsoluteFill, useCurrentFrame } from "remotion";
import { Copy } from "../copy";
import { DARK, MONO, SANS } from "../theme";
import { Caption, Caret, DraftFrame, ease, Logo, typed } from "../ui";

const p = DARK;
const CMD = "claude mcp add colzes -- npx -y @m2gas/colzes";

export const Reveal: React.FC<{ c: Copy["reveal"] }> = ({ c }) => {
  const f = useCurrentFrame();
  const mark = f >= 10;
  const markT = ease(f, 10, 26);
  const term = ease(f, 40, 52);
  const text = typed(CMD, f, 54, 0.78);
  return (
    <AbsoluteFill style={{ background: p.bg, fontFamily: SANS }}>
      <DraftFrame p={p} draw={16} />
      <div
        style={{
          position: "absolute",
          top: 100,
          left: 0,
          right: 0,
          display: "flex",
          justifyContent: "center",
          opacity: mark ? 1 : 0,
          transform: `scale(${1.04 - 0.04 * markT})`,
        }}
      >
        <Logo p={p} size={120} />
      </div>
      <div style={{ position: "absolute", top: 380, left: 0, right: 0, display: "flex", justifyContent: "center" }}>
        <Caption p={p} head={c.head} sub={c.sub} at={22} headSize={88} subSize={48} align="center" />
      </div>
      <div
        style={{
          position: "absolute",
          top: 640,
          left: 160,
          right: 160,
          border: `1px solid ${p.rule}`,
          borderLeft: `6px solid ${p.accent}`,
          padding: "30px 40px",
          background: p.hover,
          opacity: term > 0 ? 1 : 0,
          clipPath: `inset(0 ${(1 - term) * 100}% 0 0)`,
        }}
      >
        <span style={{ fontFamily: MONO, fontSize: 44, color: p.accent, marginRight: 24 }}>$</span>
        <span style={{ fontFamily: MONO, fontSize: 44, color: p.ink }}>{text}</span>
        <Caret color={p.ink} h={46} />
      </div>
      <div style={{ position: "absolute", top: 850, left: 0, right: 0, display: "flex", justifyContent: "center", gap: 28 }}>
        {["Claude Code", "Claude Desktop", "Cursor"].map((t, i) => {
          const on = f >= 122 + i * 10;
          return (
            <div
              key={t}
              style={{
                border: `1px solid ${p.rule}`,
                padding: "14px 34px",
                fontSize: 38,
                fontWeight: 550,
                color: p.ink,
                opacity: on ? 1 : 0,
                transform: `translateY(${on ? 0 : 8}px)`,
              }}
            >
              {t}
            </div>
          );
        })}
      </div>
    </AbsoluteFill>
  );
};
