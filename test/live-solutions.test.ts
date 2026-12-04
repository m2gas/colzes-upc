import { readFileSync } from "node:fs";
import { request as httpRequest } from "node:http";
import { describe, expect, it, onTestFinished } from "vitest";
import { PracticeExamLiveServer, type LiveSolutionsPayload } from "../src/practice-exam-live.js";
import { OPEN_WITH_TEXT } from "./fixtures/upcommons/contents.js";
import { buildSeedFrom, startColzes, useUpcommonsStub } from "./support/harness.js";

interface LiveAttrData {
  origin: string;
  handle: string;
  token: string;
  solution: string;
  solutions: string;
  loading: string;
  offline: string;
}

function extractLiveData(html: string): LiveAttrData | undefined {
  const match = /<main data-live="([^"]+)">/.exec(html);
  if (!match) return undefined;
  const decoded = match[1]!
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
  return JSON.parse(decoded) as LiveAttrData;
}

interface SseEvent {
  event: string;
  data: LiveSolutionsPayload;
}

interface SseHandle {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  nextEvent: () => Promise<SseEvent>;
  ended: Promise<void>;
  close: () => void;
}

function connectSse(urlStr: string, reqHeaders: Record<string, string> = {}): Promise<SseHandle> {
  return new Promise((resolve, reject) => {
    const u = new URL(urlStr);
    const req = httpRequest(
      {
        hostname: u.hostname,
        port: Number(u.port),
        path: u.pathname + u.search,
        method: "GET",
        headers: reqHeaders,
      },
      (res) => {
        let buf = "";
        const queue: SseEvent[] = [];
        const waiters: Array<(ev: SseEvent) => void> = [];
        let endResolve!: () => void;
        const ended = new Promise<void>((r) => {
          endResolve = r;
        });

        const pushEvent = (ev: SseEvent) => {
          const waiter = waiters.shift();
          if (waiter) waiter(ev);
          else queue.push(ev);
        };

        res.setEncoding("utf8");
        res.on("data", (chunk: string) => {
          buf += chunk;
          let idx: number;
          while ((idx = buf.indexOf("\n\n")) !== -1) {
            const raw = buf.slice(0, idx);
            buf = buf.slice(idx + 2);
            if (!raw || raw.startsWith(":")) continue;
            let event = "message";
            const dataLines: string[] = [];
            for (const line of raw.split("\n")) {
              if (line.startsWith("event:")) event = line.slice(6).trim();
              else if (line.startsWith("data:")) dataLines.push(line.slice(5).trim());
            }
            if (dataLines.length > 0) {
              pushEvent({ event, data: JSON.parse(dataLines.join("\n")) as LiveSolutionsPayload });
            }
          }
        });
        res.on("end", () => endResolve());
        res.on("close", () => endResolve());

        resolve({
          status: res.statusCode ?? 0,
          headers: res.headers,
          nextEvent: () =>
            queue.length > 0
              ? Promise.resolve(queue.shift()!)
              : new Promise<SseEvent>((r) => {
                  waiters.push(r);
                }),
          ended,
          close: () => {
            req.destroy();
            res.destroy();
          },
        });
      },
    );
    req.on("error", reject);
    req.end();
  });
}

describe("PracticeExamLiveServer", () => {
  it("starts lazily on 127.0.0.1, enforces token auth and null-only CORS, and streams SSE updates", async () => {
    const live = new PracticeExamLiveServer();
    onTestFinished(() => live.close());

    expect(live.isRunning).toBe(false);

    const cfg = await live.prepareExam("exam-1", 2);
    expect(live.isRunning).toBe(true);
    expect(cfg.origin).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
    expect(cfg.handle).toBe("exam-1");
    expect(cfg.token.length).toBeGreaterThanOrEqual(16);

    const solUrl = `${cfg.origin}/exams/${cfg.handle}/solutions?token=${cfg.token}`;
    const sseUrl = `${cfg.origin}/exams/${cfg.handle}/events?token=${cfg.token}`;

    // Missing / wrong token and unknown handle all return 404.
    expect((await fetch(`${cfg.origin}/exams/${cfg.handle}/solutions`)).status).toBe(404);
    expect((await fetch(`${cfg.origin}/exams/${cfg.handle}/solutions?token=wrong`)).status).toBe(404);
    expect((await fetch(`${cfg.origin}/exams/nope/solutions?token=${cfg.token}`)).status).toBe(404);
    expect((await fetch(`${cfg.origin}/exams/${cfg.handle}/events?token=wrong`)).status).toBe(404);

    // Non-GET/OPTIONS rejected with 405.
    expect((await fetch(solUrl, { method: "POST" })).status).toBe(405);

    // CORS: Origin: null (file://) is allowed; http(s) web origins are NOT.
    const nullRes = await fetch(solUrl, { headers: { Origin: "null" } });
    expect(nullRes.status).toBe(200);
    expect(nullRes.headers.get("access-control-allow-origin")).toBe("null");
    expect(nullRes.headers.get("vary")).toBe("Origin");
    expect(nullRes.headers.get("cache-control")).toBe("no-store");
    expect(nullRes.headers.get("x-content-type-options")).toBe("nosniff");
    expect(await nullRes.json()).toEqual({ solutions: {}, total: 2, done: false });

    const webRes = await fetch(solUrl, { headers: { Origin: "https://evil.example" } });
    expect(webRes.status).toBe(200);
    expect(webRes.headers.get("access-control-allow-origin")).toBeNull();

    const pnaPreflight = await fetch(solUrl, {
      method: "OPTIONS",
      headers: { Origin: "null", "Access-Control-Request-Private-Network": "true" },
    });
    expect(pnaPreflight.status).toBe(204);
    expect(pnaPreflight.headers.get("access-control-allow-origin")).toBe("null");
    expect(pnaPreflight.headers.get("access-control-allow-private-network")).toBe("true");

    const webPreflight = await fetch(solUrl, {
      method: "OPTIONS",
      headers: { Origin: "https://evil.example" },
    });
    expect(webPreflight.status).toBe(403);
    expect(webPreflight.headers.get("access-control-allow-origin")).toBeNull();

    // SSE: initial snapshot, live partial push, live final push + automatic stream end.
    const sse = await connectSse(sseUrl, { Origin: "null" });
    onTestFinished(() => sse.close());
    expect(sse.status).toBe(200);
    expect(sse.headers["access-control-allow-origin"]).toBe("null");

    const ev0 = await sse.nextEvent();
    expect(ev0).toEqual({ event: "solutions", data: { solutions: {}, total: 2, done: false } });

    live.publishSolutions("exam-1", new Map([[1, "<p>Sol 1</p>"]]));
    const ev1 = await sse.nextEvent();
    expect(ev1).toEqual({ event: "solutions", data: { solutions: { "1": "<p>Sol 1</p>" }, total: 2, done: false } });

    live.publishSolutions(
      "exam-1",
      new Map([
        [1, "<p>Sol 1</p>"],
        [2, "<p>Sol 2</p>"],
      ]),
    );
    const ev2 = await sse.nextEvent();
    expect(ev2).toEqual({
      event: "solutions",
      data: { solutions: { "1": "<p>Sol 1</p>", "2": "<p>Sol 2</p>" }, total: 2, done: true },
    });
    await sse.ended;

    // Late SSE subscriber after done=true gets immediate full snapshot and closes.
    const late = await connectSse(sseUrl, { Origin: "null" });
    onTestFinished(() => late.close());
    const evLate = await late.nextEvent();
    expect(evLate.data.done).toBe(true);
    expect(evLate.data.solutions).toEqual({ "1": "<p>Sol 1</p>", "2": "<p>Sol 2</p>" });
    await late.ended;
  });

  it("closes cleanly even with an active SSE subscriber attached", async () => {
    const live = new PracticeExamLiveServer();
    const cfg = await live.prepareExam("open-stream", 1);
    const sse = await connectSse(`${cfg.origin}/exams/${cfg.handle}/events?token=${cfg.token}`);
    onTestFinished(() => sse.close());

    const initial = await sse.nextEvent();
    expect(initial.data.done).toBe(false);

    await live.close();
    expect(live.isRunning).toBe(false);
    await sse.ended;
  });
});

describe("live HTML solutions end-to-end via MCP", () => {
  it("streams solutions live from save_practice_exam -> add_practice_exam_solutions and strips connect-src once complete", async () => {
    const stub = await useUpcommonsStub();
    const { seedPath } = await buildSeedFrom(stub);
    const colzes = await startColzes({ stub, seedPath });

    // 1. Inline solutions and explicit solutions_on_demand: false emit NO live bridge / connect-src.
    const inlineRes = await colzes.callTool("save_practice_exam", {
      title: "Inline",
      subject_code: "240016",
      language: "en",
      questions: [{ body: "Q1", solution: "A1", source_exam_ids: [OPEN_WITH_TEXT] }],
    });
    const inlineHtml = readFileSync(inlineRes.path, "utf8");
    expect(inlineRes.next_step).toBeUndefined();
    expect(extractLiveData(inlineHtml)).toBeUndefined();
    expect(inlineHtml).not.toContain("connect-src");

    const noSolRes = await colzes.callTool("save_practice_exam", {
      title: "No solutions",
      subject_code: "240016",
      language: "en",
      solutions_on_demand: false,
      questions: [{ body: "Q1", source_exam_ids: [OPEN_WITH_TEXT] }],
    });
    const noSolHtml = readFileSync(noSolRes.path, "utf8");
    expect(noSolRes.next_step).toBeUndefined();
    expect(extractLiveData(noSolHtml)).toBeUndefined();
    expect(noSolHtml).not.toContain("connect-src");

    // 2. Default save_practice_exam without solutions embeds live bridge config & connect-src.
    const saved = await colzes.callTool("save_practice_exam", {
      title: "Física I: Simulacre",
      subject_code: "240016",
      language: "ca",
      source_exam_ids: [OPEN_WITH_TEXT],
      questions: [
        { body: "Pregunta 1: calcula $v$.", source_indices: [1] },
        { body: "Pregunta 2: calcula $a$.", source_indices: [1] },
      ],
    });
    expect(saved.next_step).toContain("add_practice_exam_solutions");
    expect(saved.next_step).toContain(saved.exam_handle);
    const initialHtml = readFileSync(saved.path, "utf8");
    const liveData = extractLiveData(initialHtml);
    expect(liveData).toBeDefined();
    expect(liveData!.origin).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
    expect(liveData!.handle).toBe(saved.exam_handle);
    expect(liveData!.solution).toBe("Solució");
    expect(liveData!.solutions).toBe("Solucions");
    expect(liveData!.loading).toBe("Preparant les solucions…");
    expect(initialHtml).toContain(`connect-src ${liveData!.origin};`);
    expect(initialHtml).not.toContain("<details");

    // 3. Connect SSE as the open browser page would.
    const sse = await connectSse(
      `${liveData!.origin}/exams/${encodeURIComponent(liveData!.handle)}/events?token=${encodeURIComponent(liveData!.token)}`,
      { Origin: "null" },
    );
    onTestFinished(() => sse.close());
    expect((await sse.nextEvent()).data).toEqual({ solutions: {}, total: 2, done: false });

    // 4. Partial update: Q1 streams live; file on disk keeps data-live & connect-src for Q2.
    await colzes.callTool("add_practice_exam_solutions", {
      exam_handle: saved.exam_handle,
      solutions: [{ question_number: 1, solution: "Tenim **$v = 2t$** amb $x < 5$." }],
    });
    const ev1 = await sse.nextEvent();
    expect(ev1.data.done).toBe(false);
    expect(ev1.data.solutions["1"]).toContain("<strong>$v = 2t$</strong>");
    expect(ev1.data.solutions["1"]).toContain("$x \\lt 5$");

    const partialHtml = readFileSync(saved.path, "utf8");
    expect(partialHtml).toContain('<details class="cz-sol" data-q="1">');
    expect(extractLiveData(partialHtml)).toBeDefined();
    expect(partialHtml).toContain(`connect-src ${liveData!.origin};`);

    // 5. Complete update: Q2 streams live, SSE closes, and persisted file strips live bridge & connect-src.
    await colzes.callTool("add_practice_exam_solutions", {
      exam_handle: saved.exam_handle,
      solutions: [{ question_number: 2, solution: "$$a = 2\\,\\text{m/s}^2$$" }],
    });
    const ev2 = await sse.nextEvent();
    expect(ev2.data.done).toBe(true);
    expect(ev2.data.solutions["2"]).toContain("$$a = 2\\,\\text{m/s}^2$$");
    await sse.ended;

    const finalHtml = readFileSync(saved.path, "utf8");
    expect(finalHtml).toContain('<details class="cz-sol" data-q="1">');
    expect(finalHtml).toContain('<details class="cz-sol" data-q="2">');
    expect(extractLiveData(finalHtml)).toBeUndefined();
    expect(finalHtml).not.toContain("connect-src");
  });
});
