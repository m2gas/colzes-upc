#!/usr/bin/env node
// Entry point for `colzes`. stdout belongs to the MCP protocol: log to stderr only.

// node:sqlite still prints an ExperimentalWarning on Node 22; it is noise for students.
const emitWarning = process.emitWarning.bind(process);
process.emitWarning = ((warning: string | Error, ...rest: unknown[]) => {
  const text = typeof warning === "string" ? warning : warning.message;
  if (/SQLite is an experimental feature/.test(text)) return;
  return (emitWarning as (...args: unknown[]) => void)(warning, ...rest);
}) as typeof process.emitWarning;

const { main } = await import("./main.js");
await main(process.argv.slice(2));
