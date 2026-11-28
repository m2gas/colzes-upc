import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { writeSessionToken } from "../src/session/token-file.js";
import { RESTRICTED } from "./fixtures/upcommons/contents.js";
import {
  buildSeedFrom,
  fakeLoginBrowser,
  runLogin,
  runLogout,
  signedInState,
  startColzes,
  useUpcommonsStub,
} from "./support/harness.js";

/**
 * `colzes login` / `colzes logout`. The browser is a scripted fake (the real
 * one needs a UPC account and two-factor, so it's checked by hand: see ticket
 * 07); its effects are checked through the MCP server, as an agent sees them.
 */

async function etseib() {
  const stub = await useUpcommonsStub();
  const { seedPath } = await buildSeedFrom(stub);
  return { stub, seedPath };
}

/** What else the browser holds on the UPCommons origin after the SSO round trip. Must never be stored. */
const OTHER_COOKIES = [
  { name: "DSPACE-XSRF-COOKIE", value: "csrf-cookie-value-1234" },
  { name: "AUTH_SESSION_ID", value: "sso-session-cookie-5678" },
];

/** Every file under `dir`, as text. */
function allFileContents(dir: string): string {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => readFileSync(join(e.parentPath, e.name), "utf8"))
    .join("\n");
}

describe("colzes login", () => {
  it("waits for the sign-in, stores the UPCommons token and closes the browser; the server then reads restricted Exams", async () => {
    const { stub, seedPath } = await etseib();
    const token = stub.issueToken();
    const browser = fakeLoginBrowser([
      { cookies: [], storage: [] }, // the login page
      { cookies: OTHER_COOKIES, storage: [] }, // signing in at login.upc.edu
      signedInState(token, { cookies: OTHER_COOKIES }),
    ]);

    const { dataDir, result } = runLogin({ stub, browser });
    const { expiresAt } = await result;

    expect(browser.opened).toEqual([new URL("/login", stub.apiUrl).toString()]);
    expect(browser.closed).toBe(true);
    expect(expiresAt.getTime()).toBeGreaterThan(Date.now());

    const colzes = await startColzes({ stub, seedPath, dataDir });
    const { session } = await colzes.callTool("status");
    expect(session).toMatchObject({ logged_in: true, message: null, expires_at: expiresAt.toISOString() });
    expect((await colzes.callTool("get_exam", { exam_id: RESTRICTED })).text).toBe("Restricted Exam text");
  });

  it("stores only the token: no other cookies, and the token is never logged", async () => {
    const { stub } = await etseib();
    const token = stub.issueToken();
    const { dataDir, logs, result } = runLogin({ stub, browser: fakeLoginBrowser([signedInState(token, { cookies: OTHER_COOKIES })]) });
    await result;

    const stored = allFileContents(dataDir);
    expect(stored).toContain(token);
    for (const cookie of OTHER_COOKIES) expect(stored).not.toContain(cookie.value);
    expect(stored).not.toContain("dsAuthInfo");
    expect(logs.join("\n")).not.toContain(token);
    expect(logs.join("\n")).toMatch(/never sees your password/);
  });

  it("finds the token in the web app's storage too, and ignores entries that aren't a token", async () => {
    const { stub, seedPath } = await etseib();
    const token = stub.issueToken();
    const browser = fakeLoginBrowser([
      { cookies: [{ name: "dsAuthInfo", value: "not json" }], storage: [{ name: "dsAuthInfo", value: '{"expires":1}' }] },
      { cookies: [], storage: [{ name: "dsAuthInfo", value: JSON.stringify({ accessToken: token, expires: Date.now() + 1 }) }] },
    ]);
    const { dataDir, result } = runLogin({ stub, browser });
    await result;

    const colzes = await startColzes({ stub, seedPath, dataDir });
    expect((await colzes.callTool("status")).session.logged_in).toBe(true);
  });

  it("doesn't store a token UPCommons refuses, and keeps waiting for a real one", async () => {
    const { stub, seedPath } = await etseib();
    const stale = stub.issueToken();
    stub.revokeSessions();
    const expired = stub.issueToken(-60_000);
    const good = stub.issueToken();
    const browser = fakeLoginBrowser([signedInState(stale), signedInState(stale), signedInState(expired), signedInState(good)]);

    const { dataDir, result } = runLogin({ stub, browser });
    await result;

    const colzes = await startColzes({ stub, seedPath, dataDir });
    expect((await colzes.callTool("get_exam", { exam_id: RESTRICTED })).text).toBe("Restricted Exam text");
  });

  it("fails with advice, stores nothing, when the student closes the window", async () => {
    const { stub, seedPath } = await etseib();
    const browser = fakeLoginBrowser([{ cookies: [], storage: [] }, null]);
    const { dataDir, result } = runLogin({ stub, browser });

    await expect(result).rejects.toThrow(/closed before the login finished.*colzes login/);
    expect(browser.closed).toBe(true);
    const colzes = await startColzes({ stub, seedPath, dataDir });
    expect((await colzes.callTool("status")).session.logged_in).toBe(false);
  });

  it("gives up after the timeout and closes the browser", async () => {
    const { stub } = await etseib();
    const browser = fakeLoginBrowser([{ cookies: [], storage: [] }]);
    const { result } = runLogin({ stub, browser, timeoutMs: 50 });

    await expect(result).rejects.toThrow(/No UPCommons login.*colzes login/);
    expect(browser.closed).toBe(true);
  });

  it("replaces an earlier session; a running server picks it up", async () => {
    const { stub, seedPath } = await etseib();
    const colzes = await startColzes({ stub, seedPath, sessionToken: stub.issueToken(-60_000) });
    expect((await colzes.callTool("status")).session.logged_in).toBe(false);

    await runLogin({ stub, dataDir: colzes.dataDir, browser: fakeLoginBrowser([signedInState(stub.issueToken())]) }).result;
    expect((await colzes.callTool("status")).session.logged_in).toBe(true);
  });

  it.skipIf(process.platform === "win32")("keeps the stored token user-only (0600)", async () => {
    const { stub } = await etseib();
    const { dataDir, result } = runLogin({ stub, browser: fakeLoginBrowser([signedInState(stub.issueToken())]) });
    await result;
    const files = readdirSync(dataDir).map((name) => statSync(join(dataDir, name)).mode & 0o777);
    expect(files).toEqual([0o600]);
  });
});

describe("colzes logout", () => {
  it("ends the session at UPCommons and deletes the stored token; a running server notices", async () => {
    const { stub, seedPath } = await etseib();
    const token = stub.issueToken();
    const colzes = await startColzes({ stub, seedPath, sessionToken: token });
    expect((await colzes.callTool("status")).session.logged_in).toBe(true);

    expect(await runLogout(stub, colzes.dataDir)).toEqual({ outcome: "logged_out" });
    expect((await colzes.callTool("status")).session.logged_in).toBe(false);
    expect((await colzes.callToolRaw("get_exam", { exam_id: RESTRICTED })).isError).toBe(true);

    // The token no longer works at UPCommons either, not just on this machine.
    writeSessionToken(colzes.dataDir, token);
    expect((await colzes.callToolRaw("get_exam", { exam_id: RESTRICTED })).isError).toBe(true);
    expect((await colzes.callTool("status")).session.logged_in).toBe(false);
  });

  it("says so when there's no session, without talking to UPCommons", async () => {
    const { stub, seedPath } = await etseib();
    const colzes = await startColzes({ stub, seedPath });
    const before = stub.requestsOf("auth").length;

    expect(await runLogout(stub, colzes.dataDir)).toEqual({ outcome: "not_logged_in" });
    expect(stub.requestsOf("auth")).toHaveLength(before);
  });

  it("just deletes an expired token: there's no session left at UPCommons", async () => {
    const { stub, seedPath } = await etseib();
    const colzes = await startColzes({ stub, seedPath, sessionToken: stub.issueToken(-60_000) });
    const before = stub.requestsOf("auth").length;

    expect(await runLogout(stub, colzes.dataDir)).toEqual({ outcome: "logged_out" });
    expect(stub.requestsOf("auth")).toHaveLength(before);
    expect((await colzes.callTool("status")).session.message).toMatch(/Not logged in/);
  });

  it("treats a session UPCommons already ended as logged out", async () => {
    const { stub, seedPath } = await etseib();
    const colzes = await startColzes({ stub, seedPath, sessionToken: stub.issueToken() });
    stub.revokeSessions();

    expect(await runLogout(stub, colzes.dataDir)).toEqual({ outcome: "logged_out" });
    expect((await colzes.callTool("status")).session.message).toMatch(/Not logged in/);
  });

  it("still deletes the token when UPCommons can't be reached, and says the session there runs out by itself", async () => {
    const { stub, seedPath } = await etseib();
    const token = stub.issueToken();
    const colzes = await startColzes({ stub, seedPath, sessionToken: token });
    stub.failNext(20, 503);

    const result = await runLogout(stub, colzes.dataDir);
    expect(result).toMatchObject({ outcome: "deleted_locally", reason: expect.stringMatching(/503/) });
    expect(JSON.stringify(result)).not.toContain(token);
    expect((await colzes.callTool("status")).session.message).toMatch(/Not logged in/);
  });
});
