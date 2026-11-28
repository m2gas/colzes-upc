import { describe, expect, it } from "vitest";
import { buildSeedFrom, useUpcommonsStub } from "./support/harness.js";
import type { RecordedRequest } from "./support/upcommons-stub.js";

const gaps = (requests: RecordedRequest[]) => requests.slice(1).map((r, i) => r.at - requests[i]!.at);
/** Timer slack: setTimeout may fire a hair early relative to the stub's clock. */
const SLACK_MS = 15;

describe("traffic to UPCommons", () => {
  it("stays at about 2 requests per second with the default settings", async () => {
    const stub = await useUpcommonsStub();
    await buildSeedFrom(stub, { client: { minIntervalMs: undefined }, pageSize: 10 });

    expect(stub.requestsOf("discover")).toHaveLength(4);
    for (const gap of gaps(stub.requestsOf("discover"))) expect(gap).toBeGreaterThanOrEqual(500 - SLACK_MS);
  });

  it("identifies itself with a descriptive user-agent", async () => {
    const stub = await useUpcommonsStub();
    await buildSeedFrom(stub);
    for (const r of stub.requests) {
      expect(r.headers["user-agent"]).toMatch(/^colzes\/\S+ \(unofficial student-made .*\)$/);
    }
  });

  it("backs off and retries when UPCommons is struggling", async () => {
    const stub = await useUpcommonsStub();
    stub.failNext(2, 503);
    const { summary } = await buildSeedFrom(stub, { client: { backoffBaseMs: 100 } });

    expect(summary.exams).toBe(32);
    expect(stub.requestsOf("discover").map((r) => r.status)).toEqual([503, 503, 200]);
    const [first, second] = gaps(stub.requestsOf("discover"));
    expect(first).toBeGreaterThanOrEqual(100 - SLACK_MS);
    expect(second).toBeGreaterThanOrEqual(200 - SLACK_MS);
  });

  it("waits as long as UPCommons asks when rate limited", async () => {
    const stub = await useUpcommonsStub();
    stub.failNext(1, 429, 1);
    await buildSeedFrom(stub);

    expect(stub.requestsOf("discover").map((r) => r.status)).toEqual([429, 200]);
    expect(gaps(stub.requestsOf("discover"))[0]).toBeGreaterThanOrEqual(1000 - SLACK_MS);
  });

  it("gives up after a few retries instead of hammering UPCommons", async () => {
    const stub = await useUpcommonsStub();
    stub.failNext(10, 500);
    await expect(buildSeedFrom(stub, { client: { maxRetries: 2 } })).rejects.toThrow(/500/);
    expect(stub.requestsOf("discover")).toHaveLength(3);
  });

  it("does not retry requests UPCommons rejects outright", async () => {
    const stub = await useUpcommonsStub();
    stub.failNext(1, 404);
    await expect(buildSeedFrom(stub)).rejects.toThrow(/404/);
    expect(stub.requestsOf("discover")).toHaveLength(1);
  });
});
