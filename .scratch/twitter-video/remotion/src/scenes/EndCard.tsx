import React from "react";
import { AbsoluteFill, useCurrentFrame } from "remotion";
import { Copy } from "../copy";
import { LIGHT, MONO, SANS } from "../theme";
import { Caption, DraftFrame, ease, Logo } from "../ui";

const p = LIGHT;

export const EndCard: React.FC<{ c: Copy["end"] }> = ({ c }) => {
  const f = useCurrentFrame();
  const box = ease(f, 30, 46);
  const meta = ease(f, 44, 60);
  return (
    <AbsoluteFill style={{ background: p.bg, fontFamily: SANS }}>
      <DraftFrame p={p} draw={18} />
      <div style={{ position: "absolute", top: 100, left: 0, right: 0, textAlign: "center", opacity: f >= 6 ? 1 : 0 }}>
        <Logo p={p} size={110} />
        <div style={{ fontFamily: MONO, fontSize: 36, color: p.soft, marginTop: 26 }}>@m2gas/colzes</div>
      </div>
      <div style={{ position: "absolute", top: 448, left: 0, right: 0, display: "flex", justifyContent: "center" }}>
        <Caption p={p} head={c.head} at={14} headSize={88} align="center" />
      </div>
      <div style={{ position: "absolute", top: 600, left: 0, right: 0, display: "flex", justifyContent: "center" }}>
        <div
          style={{
            background: p.ink,
            color: p.bg,
            padding: "26px 48px",
            fontFamily: MONO,
            fontSize: 44,
            fontWeight: 500,
            borderLeft: `10px solid ${p.accent}`,
            opacity: box > 0 ? 1 : 0,
            clipPath: `inset(0 ${(1 - box) * 100}% 0 0)`,
          }}
        >
          <span style={{ color: "#f2845c", marginRight: 26 }}>$</span>claude mcp add colzes -- npx -y @m2gas/colzes
        </div>
      </div>
      <div
        style={{
          position: "absolute",
          top: 776,
          left: 0,
          right: 0,
          textAlign: "center",
          fontFamily: MONO,
          fontSize: 36,
          color: p.ink,
          opacity: meta,
        }}
      >
        github.com/m2gas/colzes-upc <span style={{ color: p.accent }}>·</span> MIT{" "}
        <span style={{ color: p.accent }}>·</span> {c.openSource}
      </div>
      <div
        style={{
          position: "absolute",
          left: 120,
          right: 120,
          bottom: 84,
          borderTop: `1px solid ${p.rule}`,
          paddingTop: 22,
          textAlign: "center",
          fontSize: 32,
          color: p.soft,
          opacity: meta,
        }}
      >
        {c.disclaimer}
      </div>
    </AbsoluteFill>
  );
};
