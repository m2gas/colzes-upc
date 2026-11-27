import { execFileSync } from "node:child_process";

/** Build once so the stdio test runs the real `colzes` binary from dist/. */
export default function setup() {
  execFileSync("npx", ["tsc", "-p", "tsconfig.build.json"], { stdio: "inherit" });
}
