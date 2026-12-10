import React from "react";
import { AbsoluteFill, useCurrentFrame } from "remotion";
import { Copy } from "../copy";
import { DARK, MONO, SANS } from "../theme";
import { Caption, DraftFrame, ease } from "../ui";

const p = DARK;

export const Privacy: React.FC<{ c: Copy["privacy"] }> = ({ c }) => {
  const f = useCurrentFrame();
  const rule = ease(f, 8, 34);
  return (
    <AbsoluteFill style={{ background: p.bg, fontFamily: SANS }}>
      <DraftFrame p={p} />
      <div style={{ position: "absolute", left: 120, top: 100 }}>
        <Caption p={p} head={c.head} sub={c.sub} headSize={88} subSize={48} />
      </div>
      <div style={{ position: "absolute", left: 120, right: 120, top: 430, height: 520 }}>
        <div style={{ position: "absolute", left: 0, top: 0, height: 2, width: `${rule * 100}%`, background: p.rule }} />
        <div style={{ position: "absolute", left: 0, bottom: 0, height: 1, width: `${rule * 100}%`, background: p.rule }} />
        <div style={{ display: "flex", height: "100%" }}>
          {c.cols.map((col, i) => {
            const at = 24 + i * 22;
            const on = f >= at;
            const t = ease(f, at, at + 16);
            return (
              <div
                key={i}
                style={{
                  flex: 1,
                  borderLeft: i && on ? `1px solid ${p.rule}` : "1px solid transparent",
                  padding: "48px 44px",
                  opacity: on ? 1 : 0,
                  transform: `translateX(${(1 - t) * -24}px)`,
                }}
              >
                <div style={{ fontFamily: MONO, fontSize: 30, color: p.accent }}>0{i + 1}</div>
                <div style={{ fontSize: 64, fontWeight: 700, color: p.ink, marginTop: 18, lineHeight: 1.05 }}>{col.title}</div>
                <div style={{ fontSize: 38, color: p.soft, marginTop: 24, lineHeight: 1.3 }}>{col.body}</div>
              </div>
            );
          })}
        </div>
      </div>
    </AbsoluteFill>
  );
};
