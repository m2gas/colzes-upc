import React from "react";
import { AbsoluteFill, useCurrentFrame } from "remotion";
import { Copy } from "../copy";
import { DARK, MONO, SANS } from "../theme";
import { Caption, Caret, DraftFrame, ease, TICK, typed } from "../ui";

const p = DARK;

export const Prompt: React.FC<{ c: Copy["prompt"] }> = ({ c }) => {
  const f = useCurrentFrame();
  const text = typed(c.text, f, 8, 1.05);
  const typing = text.length < c.text.length;
  // Tight on the prompt box first, then pull back as the tool calls run.
  const zoom = 1.14 - 0.14 * ease(f, 100, 150);
  const rowAt = [130, 190, 250];
  const doneAt = [175, 240, 330];
  return (
    <AbsoluteFill style={{ background: p.bg, fontFamily: SANS }}>
      <DraftFrame p={p} />
      <div style={{ position: "absolute", left: 120, top: 84 }}>
        <Caption p={p} head={c.head} sub={c.sub} at={0} headSize={76} subSize={44} />
      </div>
      <div
        style={{
          position: "absolute",
          left: 120,
          right: 120,
          top: 330,
          transform: `scale(${zoom})`,
          transformOrigin: "50% 0%",
        }}
      >
        <div style={{ border: `2px solid ${p.rule}` }}>
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              borderBottom: `1px solid ${p.rule}`,
              padding: "12px 28px",
              fontFamily: MONO,
              fontSize: 28,
              color: p.soft,
            }}
          >
            <span>{c.agent}</span>
            <span>colzes · MCP</span>
          </div>
          <div style={{ padding: "26px 28px", display: "flex", gap: 22, background: p.hover, minHeight: 170 }}>
            <span style={{ fontFamily: MONO, fontSize: 42, color: p.accent, lineHeight: 1.35 }}>›</span>
            <div style={{ fontSize: 44, lineHeight: 1.3, color: p.ink, fontWeight: 450 }}>
              {text}
              <Caret color={p.ink} h={44} on={typing || f < 120} />
            </div>
          </div>
          <div style={{ borderTop: `1px solid ${p.rule}` }}>
            {c.rows.map((r, i) => {
              const on = f >= rowAt[i];
              const done = f >= doneAt[i];
              const t = ease(f, rowAt[i], rowAt[i] + 14);
              return (
                <div
                  key={i}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 22,
                    padding: "20px 28px",
                    borderTop: i ? `1px solid ${p.line}` : undefined,
                    fontFamily: MONO,
                    fontSize: 32,
                    opacity: on ? 1 : 0,
                    transform: `translateX(${(1 - t) * -16}px)`,
                    minHeight: 84,
                  }}
                >
                  <span style={{ color: p.accent }}>▸</span>
                  <span style={{ color: p.ink, fontWeight: 700 }}>{r.tool}</span>
                  <span style={{ color: p.soft }}>→</span>
                  <span style={{ color: p.ink }}>{r.detail}</span>
                  <span style={{ marginLeft: "auto", width: 120, textAlign: "right" }}>
                    {done ? (
                      <svg viewBox="0 0 24 24" width={38} height={38}>
                        <path d={TICK} fill="none" stroke={p.accent} strokeWidth={2.8} strokeLinecap="round" strokeLinejoin="round" />
                      </svg>
                    ) : (
                      <span style={{ color: p.soft }}>{"···".slice(0, 1 + (Math.floor(f / 8) % 3))}</span>
                    )}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </AbsoluteFill>
  );
};
