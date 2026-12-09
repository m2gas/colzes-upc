import { createHash } from "node:crypto";
import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import type { Duplex } from "node:stream";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CdpSocket, ChromiumWindow, chromiumLaunchSpec } from "../src/session/browser/chromium.js";
import type { DetectSystem } from "../src/session/browser/detect.js";
import { localLoginBrowser } from "../src/session/browser/index.js";
import type { BrowserProcess } from "../src/session/browser/process.js";

interface CdpMessage {
  id?: number;
  method?: string;
  params?: Record<string, unknown>;
  sessionId?: string;
}

/** Minimal zero-dependency RFC 6455 loopback server for testing `CdpSocket` with Node's built-in `WebSocket`. */
async function startFakeCdpServer(
  onMessage: (msg: CdpMessage, helpers: { send(payload: unknown): void; close(): void }) => void,
) {
  let activeSocket: Duplex | undefined;
  const openSockets = new Set<Duplex>();

  const sendText = (socket: Duplex, text: string) => {
    const payload = Buffer.from(text, "utf8");
    let header: Buffer;
    if (payload.length < 126) {
      header = Buffer.from([0x81, payload.length]);
    } else {
      header = Buffer.alloc(4);
      header[0] = 0x81;
      header[1] = 126;
      header.writeUInt16BE(payload.length, 2);
    }
    socket.write(Buffer.concat([header, payload]));
  };

  const server = createServer();
  server.on("upgrade", (req: IncomingMessage, socket: Duplex) => {
    const key = req.headers["sec-websocket-key"];
    if (typeof key !== "string") {
      socket.destroy();
      return;
    }
    const accept = createHash("sha1")
      .update(key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11")
      .digest("base64");
    socket.write(
      "HTTP/1.1 101 Switching Protocols\r\n" +
        "Upgrade: websocket\r\n" +
        "Connection: Upgrade\r\n" +
        `Sec-WebSocket-Accept: ${accept}\r\n\r\n`,
    );
    activeSocket = socket;
    openSockets.add(socket);
    socket.on("close", () => openSockets.delete(socket));

    let buf = Buffer.alloc(0);
    socket.on("data", (chunk: Buffer) => {
      buf = Buffer.concat([buf, chunk]);
      while (buf.length >= 2) {
        const opcode = buf[0]! & 0x0f;
        const masked = (buf[1]! & 0x80) !== 0;
        let len = buf[1]! & 0x7f;
        let offset = 2;
        if (len === 126) {
          if (buf.length < 4) return;
          len = buf.readUInt16BE(2);
          offset = 4;
        } else if (len === 127) {
          if (buf.length < 10) return;
          len = Number(buf.readBigUInt64BE(2));
          offset = 10;
        }
        const maskLen = masked ? 4 : 0;
        if (buf.length < offset + maskLen + len) return;
        const mask = masked ? buf.subarray(offset, offset + 4) : undefined;
        const payload = Buffer.from(buf.subarray(offset + maskLen, offset + maskLen + len));
        buf = buf.subarray(offset + maskLen + len);
        if (mask) {
          for (let i = 0; i < payload.length; i++) payload[i] = payload[i]! ^ mask[i % 4]!;
        }
        if (opcode === 0x8) {
          if (!socket.writableEnded) socket.end(Buffer.from([0x88, 0x00]));
          return;
        }
        if (opcode === 0x1) {
          const msg = JSON.parse(payload.toString("utf8")) as CdpMessage;
          onMessage(msg, {
            send: (data) => {
              if (!socket.writableEnded) sendText(socket, JSON.stringify(data));
            },
            close: () => {
              if (!socket.writableEnded) socket.end(Buffer.from([0x88, 0x00]));
            },
          });
        }
      }
    });
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const { port } = server.address() as AddressInfo;
  return {
    url: `ws://127.0.0.1:${port}/devtools/browser/test`,
    push(payload: unknown) {
      if (!activeSocket) throw new Error("no active WebSocket client");
      sendText(activeSocket, JSON.stringify(payload));
    },
    dropClient() {
      if (activeSocket && !activeSocket.writableEnded) activeSocket.end(Buffer.from([0x88, 0x00]));
    },
    async close() {
      for (const s of openSockets) s.destroy();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  while (cleanups.length > 0) await cleanups.pop()!();
  vi.restoreAllMocks();
});

describe("chromiumLaunchSpec", () => {
  it("uses --remote-debugging-pipe and 5 stdio entries on POSIX", () => {
    for (const platform of ["linux", "darwin"] as const) {
      const spec = chromiumLaunchSpec({ profileDir: "/tmp/p", url: "https://upcommons.upc.edu/login", headless: false }, platform);
      expect(spec.transport).toBe("pipe");
      expect(spec.args).toContain("--remote-debugging-pipe");
      expect(spec.args).not.toContain("--remote-debugging-port=0");
      expect(spec.args).not.toContain("--headless=new");
      expect(spec.stdio).toEqual(["ignore", "ignore", "pipe", "pipe", "pipe"]);
    }
  });

  it("uses --remote-debugging-port=0 and 3 stdio entries on Windows", () => {
    const spec = chromiumLaunchSpec({ profileDir: "C:\\temp\\p", url: "https://upcommons.upc.edu/login", headless: true }, "win32");
    expect(spec.transport).toBe("websocket");
    expect(spec.args).toContain("--remote-debugging-port=0");
    expect(spec.args).not.toContain("--remote-debugging-pipe");
    expect(spec.args).toContain("--headless=new");
    expect(spec.stdio).toEqual(["ignore", "ignore", "pipe"]);
  });
});

describe("CdpSocket", () => {
  it("round-trips CDP commands (with sessionId), errors, and server events over WebSocket", async () => {
    const received: CdpMessage[] = [];
    const server = await startFakeCdpServer((msg, { send }) => {
      received.push(msg);
      if (msg.method === "Browser.getVersion") {
        send({ id: msg.id, result: { userAgent: "Chrome/130" } });
      } else if (msg.method === "Runtime.evaluate") {
        send({ id: msg.id, result: { result: { value: [msg.sessionId] } } });
      } else if (msg.method === "Failing.command") {
        send({ id: msg.id, error: { message: "boom from CDP" } });
      }
    });
    cleanups.push(() => server.close());

    const socket = await CdpSocket.connect(server.url);
    cleanups.push(async () => socket.markClosed());

    const events: { method: string; params: Record<string, unknown> }[] = [];
    socket.onEvent = (method, params) => events.push({ method, params });

    const version = await socket.send("Browser.getVersion");
    expect(version).toEqual({ userAgent: "Chrome/130" });

    const evalRes = await socket.send("Runtime.evaluate", { expression: "1+1" }, "session-42");
    expect(evalRes).toEqual({ result: { value: ["session-42"] } });
    expect(received[1]).toMatchObject({ method: "Runtime.evaluate", params: { expression: "1+1" }, sessionId: "session-42" });

    await expect(socket.send("Failing.command")).rejects.toThrow("boom from CDP");

    server.push({ method: "Target.detachedFromTarget", params: { sessionId: "session-42" } });
    await vi.waitFor(() => expect(events).toHaveLength(1));
    expect(events[0]).toEqual({ method: "Target.detachedFromTarget", params: { sessionId: "session-42" } });
  });

  it("rejects in-flight and subsequent sends when closed locally or remotely", async () => {
    const server = await startFakeCdpServer(() => {
      // intentionally never reply so requests remain in-flight
    });
    cleanups.push(() => server.close());

    const s1 = await CdpSocket.connect(server.url);
    const pending1 = s1.send("Target.getTargets");
    s1.markClosed();
    expect(s1.closed).toBe(true);
    await expect(pending1).rejects.toThrow(/browser connection closed/);
    await expect(s1.send("Target.getTargets")).rejects.toThrow(/browser connection closed/);

    const s2 = await CdpSocket.connect(server.url);
    const pending2 = s2.send("Target.getTargets");
    server.dropClient();
    await expect(pending2).rejects.toThrow(/browser connection closed/);
    expect(s2.closed).toBe(true);
  });

  it("drives ChromiumWindow identically over CdpSocket including Target.detachedFromTarget re-attach", async () => {
    let attachCount = 0;
    const server = await startFakeCdpServer((msg, { send }) => {
      if (msg.method === "Target.getTargets") {
        send({
          id: msg.id,
          result: { targetInfos: [{ targetId: "t1", type: "page", url: "https://upcommons.upc.edu/login", title: "Login" }] },
        });
      } else if (msg.method === "Target.attachToTarget") {
        attachCount += 1;
        send({ id: msg.id, result: { sessionId: `sess-${attachCount}` } });
      } else if (msg.method === "Network.getCookies") {
        send({
          id: msg.id,
          result: { cookies: [{ name: "dsAuthInfo", value: '{"accessToken":"tok-1"}' }] },
        });
      } else if (msg.method === "Runtime.evaluate") {
        send({ id: msg.id, result: { result: { value: [] } } });
      }
    });
    cleanups.push(() => server.close());

    const socket = await CdpSocket.connect(server.url);
    cleanups.push(async () => socket.markClosed());

    const fakeProc = { lastOutput: () => "", stop: async () => {} } as unknown as BrowserProcess;
    const win = new ChromiumWindow(socket, fakeProc, "https://upcommons.upc.edu");

    const state1 = await win.readAuthState();
    expect(state1).toEqual({ cookies: [{ name: "dsAuthInfo", value: '{"accessToken":"tok-1"}' }], storage: [] });
    expect(attachCount).toBe(1);

    // Target detachment evicts the cached session so the next poll re-attaches.
    server.push({ method: "Target.detachedFromTarget", params: { sessionId: "sess-1" } });
    await new Promise((r) => setTimeout(r, 30));

    const state2 = await win.readAuthState();
    expect(state2?.cookies).toHaveLength(1);
    expect(attachCount).toBe(2);
  });
});

describe("localLoginBrowser signal hygiene & startup error wording", () => {
  function missingBinarySystem(): DetectSystem {
    const fakeExe = "/no/such/colzes-fake-chrome";
    return {
      platform: "linux",
      env: { COLZES_BROWSER: fakeExe },
      homedir: "/tmp",
      isExecutable: (p) => p === fakeExe,
      realpath: (p) => p,
      readText: () => undefined,
    };
  }

  it("does not install SIGINT/SIGTERM/SIGHUP listeners when exitOnSignal is false, and mentions npx @m2gas/colzes login on failure", async () => {
    const onSpy = vi.spyOn(process, "on");
    const browser = localLoginBrowser({ system: missingBinarySystem(), exitOnSignal: false });

    await expect(browser.open("https://upcommons.upc.edu/login")).rejects.toThrow(/Run `npx @m2gas\/colzes login` again/);

    const registeredSignals = onSpy.mock.calls.map(([event]) => event);
    expect(registeredSignals).not.toContain("SIGINT");
    expect(registeredSignals).not.toContain("SIGTERM");
    expect(registeredSignals).not.toContain("SIGHUP");
  });

  it("installs and cleans up SIGINT/SIGTERM/SIGHUP listeners by default (exitOnSignal: true)", async () => {
    const onSpy = vi.spyOn(process, "on");
    const offSpy = vi.spyOn(process, "off");
    const browser = localLoginBrowser({ system: missingBinarySystem() });

    await expect(browser.open("https://upcommons.upc.edu/login")).rejects.toThrow(/Run `npx @m2gas\/colzes login` again/);

    const registeredSignals = onSpy.mock.calls.map(([event]) => event);
    const removedSignals = offSpy.mock.calls.map(([event]) => event);
    for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"]) {
      expect(registeredSignals).toContain(sig);
      expect(removedSignals).toContain(sig);
    }
  });
});
