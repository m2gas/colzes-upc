import { bundle } from "@remotion/bundler";
import { renderStill, selectComposition } from "@remotion/renderer";
import path from "node:path";
const [comp, ...frames] = process.argv.slice(2);
const serveUrl = await bundle({ entryPoint: path.resolve("src/index.ts"), enableRspack: true });
const composition = await selectComposition({ serveUrl, id: comp, browserExecutable: "/opt/pw-browsers/chromium" });
for (const f of frames) {
  await renderStill({ composition, serveUrl, frame: Number(f), output: `/tmp/stills/${comp}-${f}.png`, browserExecutable: "/opt/pw-browsers/chromium", scale: 0.5 });
  console.log("still", f);
}
