import { statSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { OPEN_WITH_TEXT, RESTRICTED } from "./fixtures/upcommons/contents.js";
import { buildSeedFrom, startColzes, useUpcommonsStub } from "./support/harness.js";
import { TOKEN_LIFETIME_MS, type UpcommonsStub } from "./support/upcommons-stub.js";
import { sessionFilePath, writeSessionToken } from "../src/session/token-file.js";

const MINUTE = 60_000;
/** The production renewal margin is 5 minutes; a token with less left is renewed straight away. */
const NEARLY_EXPIRED_MS = 2 * MINUTE;

async function etseib() {
  const stub = await useUpcommonsStub();
  const { seedPath } = await buildSeedFrom(stub);
  return { stub, seedPath };
}

const bearerOf = (r: { headers: Record<string, unknown> }) =>
  String(r.headers.authorization ?? "").match(/^Bearer (\S+)$/)?.[1];

/** The downloads of Exam files (PDF, TEXT), not listings. */
function downloads(stub: UpcommonsStub) {
  return stub.requestsOf("content").filter((r) => r.path.endsWith("/content"));
}

describe("restricted Exams with a stored session", () => {
  it("reads a restricted Exam with the stored UPCommons token", async () => {
    const { stub, seedPath } = await etseib();
    const token = stub.issueToken();
    const colzes = await startColzes({ stub, seedPath, sessionToken: token });

    const exam = await colzes.callTool("get_exam", { exam_id: RESTRICTED });
    expect(exam.text).toBe("Restricted Exam text");
    expect(exam.text_source).toBe("upcommons");
    await colzes.client.readResource({ uri: exam.pdf_resource_uri });
    expect(downloads(stub).map(bearerOf)).toEqual([token, token]); // the text, then the PDF
  });

  it("reports the session in status: logged in, and when it expires", async () => {
    const { stub, seedPath } = await etseib();
    const before = Date.now();
    const colzes = await startColzes({ stub, seedPath, sessionToken: stub.issueToken() });

    const { session, index } = await colzes.callTool("status");
    expect(index.exams_indexed).toBe(32);
    expect(session).toMatchObject({ logged_in: true, message: null });
    const expiresAt = Date.parse(session.expires_at);
    expect(expiresAt).toBeGreaterThan(before + TOKEN_LIFETIME_MS - 2000);
    expect(expiresAt).toBeLessThanOrEqual(Date.now() + TOKEN_LIFETIME_MS);
  });

  it("picks up a login made while the server is running, without a restart", async () => {
    const { stub, seedPath } = await etseib();
    const colzes = await startColzes({ stub, seedPath });
    expect((await colzes.callToolRaw("get_exam", { exam_id: RESTRICTED })).isError).toBe(true);

    writeSessionToken(colzes.dataDir, stub.issueToken()); // what `colzes login` does
    expect((await colzes.callTool("status")).session.logged_in).toBe(true);
    expect((await colzes.callTool("get_exam", { exam_id: RESTRICTED })).text).toBe("Restricted Exam text");
  });
});

describe("without a valid session", () => {
  it("fails a restricted read with a `colzes login` instruction", async () => {
    const { stub, seedPath } = await etseib();
    const colzes = await startColzes({ stub, seedPath });

    const result = await colzes.callToolRaw("get_exam", { exam_id: RESTRICTED });
    expect(result.isError).toBe(true);
    const message = JSON.stringify(result.content);
    expect(message).toMatch(/restricted to the UPC community/);
    expect(message).toMatch(/not logged in/i);
    expect(message).toMatch(/colzes login/);
  });

  it("keeps search, listing and open-access reads working, and sends no token", async () => {
    const { stub, seedPath } = await etseib();
    const colzes = await startColzes({ stub, seedPath });

    expect((await colzes.callTool("find_subjects", { query: "física" })).subjects.length).toBeGreaterThan(0);
    expect((await colzes.callTool("list_exams", { subject_code: "240016" })).exams.length).toBeGreaterThan(0);
    expect((await colzes.callTool("get_exam", { exam_id: OPEN_WITH_TEXT })).text_source).toBe("upcommons");
    expect(stub.requests.filter((r) => r.headers.authorization)).toEqual([]);
    expect(stub.requestsOf("auth")).toEqual([]);
  });

  it("reports not logged in, with no expiry, and says how to log in", async () => {
    const { stub, seedPath } = await etseib();
    const colzes = await startColzes({ stub, seedPath });

    const { session } = await colzes.callTool("status");
    expect(session).toMatchObject({ logged_in: false, expires_at: null });
    expect(session.message).toMatch(/colzes login/);
  });

  it("treats an expired token as logged out: it isn't sent or renewed, and the error says it expired", async () => {
    const { stub, seedPath } = await etseib();
    const colzes = await startColzes({ stub, seedPath, sessionToken: stub.issueToken(-MINUTE) });

    const result = await colzes.callToolRaw("get_exam", { exam_id: RESTRICTED });
    expect(result.isError).toBe(true);
    expect(JSON.stringify(result.content)).toMatch(/expired.*colzes login/i);

    const { session } = await colzes.callTool("status");
    expect(session.logged_in).toBe(false);
    expect(Date.parse(session.expires_at)).toBeLessThan(Date.now());
    expect(session.message).toMatch(/expired.*colzes login/i);
    expect(stub.requests.filter((r) => r.headers.authorization)).toEqual([]);
    expect(stub.requestsOf("auth")).toEqual([]);
  });

  it("stops using a session UPCommons no longer accepts, and keeps open-access reads working", async () => {
    const { stub, seedPath } = await etseib();
    const colzes = await startColzes({ stub, seedPath, sessionToken: stub.issueToken() });
    stub.revokeSessions(); // e.g. the student logged out in the browser

    const restricted = await colzes.callToolRaw("get_exam", { exam_id: RESTRICTED });
    expect(restricted.isError).toBe(true);
    expect(JSON.stringify(restricted.content)).toMatch(/colzes login/);
    const { session } = await colzes.callTool("status");
    expect(session).toMatchObject({ logged_in: false });
    expect(session.message).toMatch(/no longer accepts.*colzes login/i);

    const before = stub.requests.length;
    expect((await colzes.callTool("get_exam", { exam_id: OPEN_WITH_TEXT })).text_source).toBe("upcommons");
    expect(stub.requests.slice(before).filter((r) => r.headers.authorization)).toEqual([]);
  });
});

describe("session renewal", () => {
  it("renews a token close to expiry, with CSRF, and uses the fresh token", async () => {
    const { stub, seedPath } = await etseib();
    const old = stub.issueToken(NEARLY_EXPIRED_MS);
    const colzes = await startColzes({ stub, seedPath, sessionToken: old });

    await vi.waitFor(async () => {
      const { session } = await colzes.callTool("status");
      expect(Date.parse(session.expires_at)).toBeGreaterThan(Date.now() + TOKEN_LIFETIME_MS - MINUTE);
    });

    const [csrf, login] = stub.requestsOf("auth");
    expect(csrf).toMatchObject({ method: "GET", path: "security/csrf", status: 204 });
    expect(login).toMatchObject({ method: "POST", path: "authn/login", status: 200 });
    expect(bearerOf(login!)).toBe(old);
    expect(login!.headers["x-xsrf-token"]).toEqual(expect.any(String));
    expect(login!.headers.cookie).toContain(`DSPACE-XSRF-COOKIE=${login!.headers["x-xsrf-token"]}`);

    await colzes.callTool("get_exam", { exam_id: RESTRICTED });
    const used = downloads(stub).map(bearerOf);
    expect(used).toHaveLength(1);
    expect(used.every((t) => t && t !== old)).toBe(true);
  });

  it("keeps the renewed token for the next run", async () => {
    const { stub, seedPath } = await etseib();
    const colzes = await startColzes({ stub, seedPath, sessionToken: stub.issueToken(NEARLY_EXPIRED_MS) });
    await vi.waitFor(() => expect(stub.requestsOf("auth").filter((r) => r.status === 200)).toHaveLength(1));
    const { session } = await colzes.callTool("status");
    await colzes.close();

    const later = await startColzes({ stub, seedPath, dataDir: colzes.dataDir });
    expect((await later.callTool("status")).session).toEqual(session);
    expect((await later.callTool("get_exam", { exam_id: RESTRICTED })).text).toBe("Restricted Exam text");
  });

  it("keeps renewing while the server runs, each time with the latest token", async () => {
    const { stub, seedPath } = await etseib();
    const first = stub.issueToken();
    // Renew one second after each fresh token instead of 25 minutes after.
    await startColzes({ stub, seedPath, sessionToken: first, renewBeforeMs: TOKEN_LIFETIME_MS - 1000 });

    await vi.waitFor(() => expect(stub.requestsOf("auth").filter((r) => r.path === "authn/login")).toHaveLength(3), {
      timeout: 6000,
      interval: 100,
    });
    const logins = stub.requestsOf("auth").filter((r) => r.path === "authn/login");
    expect(logins.every((r) => r.status === 200)).toBe(true);
    const sent = logins.map(bearerOf);
    expect(sent[0]).toBe(first);
    expect(new Set(sent).size).toBe(3);
  });

  it("reports a session UPCommons refuses to renew as logged out", async () => {
    const { stub, seedPath } = await etseib();
    const token = stub.issueToken(NEARLY_EXPIRED_MS);
    stub.revokeSessions();
    const colzes = await startColzes({ stub, seedPath, sessionToken: token });

    await vi.waitFor(async () => {
      const { session } = await colzes.callTool("status");
      expect(session).toMatchObject({ logged_in: false, message: expect.stringMatching(/colzes login/) });
    });
    expect(stub.requestsOf("auth").find((r) => r.path === "authn/login")?.status).toBe(401);
  });
});

describe("keeping the token secret", () => {
  it("never puts the token in tool output or logs", async () => {
    const { stub, seedPath } = await etseib();
    const old = stub.issueToken(NEARLY_EXPIRED_MS);
    const colzes = await startColzes({ stub, seedPath, sessionToken: old });
    await vi.waitFor(() => expect(stub.requestsOf("auth").filter((r) => r.status === 200)).toHaveLength(1));

    const outputs = [
      await colzes.callToolRaw("status"),
      await colzes.callToolRaw("get_exam", { exam_id: RESTRICTED }),
    ];
    stub.revokeSessions();
    outputs.push(await colzes.callToolRaw("get_exam", { exam_id: OPEN_WITH_TEXT }), await colzes.callToolRaw("status"));

    const tokens = stub.requests.map(bearerOf).filter((t): t is string => !!t);
    expect(tokens).toContain(old);
    expect(new Set(tokens).size).toBeGreaterThan(1); // the renewed one was used too
    const seen = JSON.stringify(outputs) + "\n" + colzes.logs.join("\n");
    for (const t of new Set(tokens)) {
      expect(seen).not.toContain(t);
      // Not even its signature part.
      expect(seen).not.toContain(t.split(".")[2]);
    }
    expect(colzes.logs.some((l) => /renewed/i.test(l))).toBe(true);
  });

  it.skipIf(process.platform === "win32")("stores the token readable by the student's user only", async () => {
    const { stub, seedPath } = await etseib();
    const colzes = await startColzes({ stub, seedPath, sessionToken: stub.issueToken(NEARLY_EXPIRED_MS) });
    expect(statSync(sessionFilePath(colzes.dataDir)).mode & 0o777).toBe(0o600);
    await vi.waitFor(() => expect(stub.requestsOf("auth").filter((r) => r.status === 200)).toHaveLength(1));
    // Still user-only after the server rewrote it with the renewed token.
    await vi.waitFor(async () => {
      expect(Date.parse((await colzes.callTool("status")).session.expires_at)).toBeGreaterThan(Date.now() + 20 * MINUTE);
    });
    expect(statSync(sessionFilePath(colzes.dataDir)).mode & 0o777).toBe(0o600);
  });
});
