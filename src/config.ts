import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { z } from "zod";

/**
 * Which part of UPCommons the seed covers. Configuration, never code: adding a
 * School is a new scope file plus a seed rebuild.
 */
export const HarvestScopeSchema = z.object({
  /** Human label written into the seed header, e.g. "UPC (all Schools)". */
  label: z.string().min(1),
  /** UPCommons community or collection UUIDs to harvest; overlaps are deduped. */
  scopes: z
    .array(z.object({ id: z.string().uuid(), description: z.string().optional() }))
    .min(1),
});

export type HarvestScope = z.infer<typeof HarvestScopeSchema>;

/** Package root (works from both `src/` under tests and `dist/` when installed). */
export const PACKAGE_ROOT = fileURLToPath(new URL("..", import.meta.url));

export const DEFAULT_SCOPE_PATH = `${PACKAGE_ROOT}config/scope.json`;
export const DEFAULT_SEED_PATH = `${PACKAGE_ROOT}seed/seed.sql`;

export async function loadHarvestScope(path = DEFAULT_SCOPE_PATH): Promise<HarvestScope> {
  return HarvestScopeSchema.parse(JSON.parse(await readFile(path, "utf8")));
}
