import { closeSync, openSync, readSync } from "node:fs";

/** The header lines `renderSeed` writes come first and are short; this is plenty for them. */
const HEADER_BYTES = 64 * 1024;

/**
 * The UPCommons scopes a seed file was built from (its `-- scope-ids:` header),
 * read without loading the whole file. Empty when the seed has no such line.
 */
export function readSeedScopeIds(path: string): string[] {
  const fd = openSync(path, "r");
  try {
    const buffer = Buffer.alloc(HEADER_BYTES);
    const read = readSync(fd, buffer, 0, HEADER_BYTES, 0);
    const head = buffer.subarray(0, read).toString("utf8");
    return parseScopeIds(head.match(/^-- scope-ids: (.*)$/m)?.[1]);
  } finally {
    closeSync(fd);
  }
}

/** `a,b,c` as written in the seed header and the store's meta. */
export function parseScopeIds(value: string | undefined): string[] {
  return (value ?? "").split(",").map((s) => s.trim()).filter(Boolean);
}

/** Same scopes, in any order. */
export function sameScopes(a: string[], b: string[]): boolean {
  const left = new Set(a.map((s) => s.toLowerCase()));
  const right = new Set(b.map((s) => s.toLowerCase()));
  return left.size === right.size && [...left].every((s) => right.has(s));
}
