import React, { useEffect, useState } from "react";
import { AbsoluteFill, cancelRender, continueRender, delayRender, Series } from "remotion";
import { COPY, Lang } from "./copy";
import { EndCard } from "./scenes/EndCard";
import { Exam } from "./scenes/Exam";
import { Hook } from "./scenes/Hook";
import { Privacy } from "./scenes/Privacy";
import { Prompt } from "./scenes/Prompt";
import { Reveal } from "./scenes/Reveal";
import { BEATS } from "./theme";

const FONTS = [
  '400 40px "National Park Variable"',
  '700 40px "National Park Variable"',
  '400 40px "JetBrains Mono"',
  '500 40px "JetBrains Mono"',
  '700 40px "JetBrains Mono"',
  '400 40px KaTeX_Main',
  'italic 400 40px KaTeX_Math',
];

export const ColzesVideo: React.FC<{ lang: Lang }> = ({ lang }) => {
  const [handle] = useState(() => delayRender("fonts"));
  useEffect(() => {
    Promise.all(FONTS.map((f) => document.fonts.load(f)))
      .then(() => document.fonts.ready)
      .then(() => continueRender(handle))
      .catch((e) => cancelRender(e));
  }, [handle]);
  const c = COPY[lang];
  return (
    <AbsoluteFill style={{ background: "#fff" }}>
      <Series>
        <Series.Sequence durationInFrames={BEATS.hook} premountFor={0}>
          <Hook c={c.hook} />
        </Series.Sequence>
        <Series.Sequence durationInFrames={BEATS.reveal}>
          <Reveal c={c.reveal} />
        </Series.Sequence>
        <Series.Sequence durationInFrames={BEATS.prompt}>
          <Prompt c={c.prompt} />
        </Series.Sequence>
        <Series.Sequence durationInFrames={BEATS.exam}>
          <Exam lang={lang} c={c.exam} />
        </Series.Sequence>
        <Series.Sequence durationInFrames={BEATS.privacy}>
          <Privacy c={c.privacy} />
        </Series.Sequence>
        <Series.Sequence durationInFrames={BEATS.end}>
          <EndCard c={c.end} />
        </Series.Sequence>
      </Series>
    </AbsoluteFill>
  );
};
