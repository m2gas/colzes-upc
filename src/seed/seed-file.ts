import { closeSync, openSync, readSync } from "node:fs";

/** The header lines `renderSeed` writes come first and are short; this is plenty for them. */
const HEADER_BYTES = 64 * 1024;

export interface SeedHeader {
  /** The UPCommons scopes the seed was built from (`-- scope-ids:`); empty when it has no such line. */
  scopeIds: string[];
  /** The title parser that wrote its kinds (`-- title-parser:`). */
  titleParserVersion: number;
}

/** A seed file's header lines, read without loading the whole file. */
export function readSeedHeader(path: string): SeedHeader {
  const fd = openSync(path, "r");
  try {
    const buffer = Buffer.alloc(HEADER_BYTES);
    const read = readSync(fd, buffer, 0, HEADER_BYTES, 0);
    const head = buffer.subarray(0, read).toString("utf8");
    return {
      scopeIds: parseScopeIds(head.match(/^-- scope-ids: (.*)$/m)?.[1]),
      titleParserVersion: parseTitleParserVersion(head),
    };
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

/**
 * The `-- title-parser:` version in a seed's text. Seeds written before it
 * existed (before "Recuperació" was a Resit) were all written by version 1.
 */
export function parseTitleParserVersion(seedHead: string): number {
  return Number(seedHead.match(/^-- title-parser: (\d+)$/m)?.[1] ?? 1);
}
