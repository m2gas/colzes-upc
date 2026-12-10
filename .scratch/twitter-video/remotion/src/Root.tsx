import React from "react";
import { Composition } from "remotion";
import { ColzesVideo } from "./Video";
import { FPS, TOTAL } from "./theme";

export const RemotionRoot: React.FC = () => (
  <>
    <Composition id="Colzes-CA" component={ColzesVideo} durationInFrames={TOTAL} fps={FPS} width={1920} height={1080} defaultProps={{ lang: "ca" as const }} />
    <Composition id="Colzes-EN" component={ColzesVideo} durationInFrames={TOTAL} fps={FPS} width={1920} height={1080} defaultProps={{ lang: "en" as const }} />
  </>
);
