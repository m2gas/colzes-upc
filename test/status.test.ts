import { describe, expect, it } from "vitest";
import { buildSeedFrom, startColzes, useUpcommonsStub } from "./support/harness.js";

describe("status", () => {
  it("is offered to the agent as a tool", async () => {
    const stub = await useUpcommonsStub();
    const colzes = await startColzes({ stub });
    const { tools } = await colzes.client.listTools();
    expect(tools.find((t) => t.name === "status")?.description).toMatch(/how fresh/i);
  });

  it("reports how fresh the index is and how many Exams are indexed and cached", async () => {
    const stub = await useUpcommonsStub();
    const { seedPath } = await buildSeedFrom(stub);
    const startedAt = new Date().toISOString();
    const colzes = await startColzes({ stub, seedPath });

    const { index } = await colzes.callTool("status");
    expect(index).toMatchObject({
      exams_indexed: 32,
      exams_cached: 0,
      newest_exam_added_at: "2026-11-16T10:23:48Z",
      top_up: { state: "succeeded", exams_added: 0, message: null },
    });
    expect(index.last_sync_at >= startedAt).toBe(true);
    expect(index.seed_loaded_at >= startedAt).toBe(true);
  });

  it("says when there is no index to top up", async () => {
    const stub = await useUpcommonsStub();
    const colzes = await startColzes({ stub });

    const { index } = await colzes.callTool("status");
    expect(index).toMatchObject({ exams_indexed: 0, newest_exam_added_at: null, last_sync_at: null, top_up: { state: "skipped" } });
    expect(stub.requestsOf("discover")).toEqual([]);
  });
});
