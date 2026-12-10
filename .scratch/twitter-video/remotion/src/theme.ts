import { Easing } from "remotion";
import "@fontsource-variable/national-park/wght.css";
import "@fontsource/jetbrains-mono/400.css";
import "@fontsource/jetbrains-mono/500.css";
import "@fontsource/jetbrains-mono/700.css";

/** Colour tokens copied from src/practice-exam-page.ts. */
export const LIGHT = {
  bg: "#ffffff",
  ink: "#181817",
  rule: "#181817",
  soft: "#575652",
  line: "#ceccc6",
  accent: "#c5381c",
  hover: "#f4f3ef",
  sel: "#ece9e2",
};
export const DARK = {
  bg: "#151514",
  ink: "#f0eee9",
  rule: "#7a766e",
  soft: "#a7a39b",
  line: "#3d3b37",
  accent: "#f2845c",
  hover: "#201f1d",
  sel: "#2c2a26",
};
export type Palette = typeof LIGHT;

export const SANS = '"National Park Variable","National Park",Bahnschrift,Inter,system-ui,sans-serif';
export const MONO = '"JetBrains Mono","Cascadia Code","SF Mono",monospace';

/** cubic-bezier(0.16, 1, 0.3, 1): the brief's crisp exponential ease-out. */
export const EASE = Easing.bezier(0.16, 1, 0.3, 1);

export const FPS = 60;
/** Beat lengths in frames (60 fps). Total 2166 ≈ 36.1 s (v2 pacing). */
export const BEATS = {
  hook: 240,
  reveal: 210,
  prompt: 330,
  exam: 876, // beats 4 + 5 (one continuous sheet)
  privacy: 210,
  end: 300,
};
export const EXAM_BEAT4 = 480;
export const TOTAL = Object.values(BEATS).reduce((a, b) => a + b, 0);
