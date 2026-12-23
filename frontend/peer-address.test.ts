// @vitest-environment node
import http, { type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { createRequire } from "node:module";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// The image loads it the same way: before any server exists.
createRequire(import.meta.url)("./peer-address.cjs");

const seen: Array<string | string[] | undefined> = [];
const note = (request: IncomingMessage) =>
  seen.push(request.headers["x-mailpilot-peer"]);
const server = http.createServer((request, response) => {
  note(request);
  response.end();
});
server.on("upgrade", (request, socket) => {
  note(request);
  socket.end("HTTP/1.1 403 Forbidden\r\n\r\n");
});
server.on("checkContinue", (request, response) => {
  note(request);
  response.end();
});
let port = 0;

beforeAll(
  () =>
    new Promise<void>((ready) =>
      server.listen(0, "127.0.0.1", () => {
        port = (server.address() as AddressInfo).port;
        ready();
      }),
    ),
);
afterAll(() => new Promise((closed) => server.close(closed)));

/** Send a request that claims an address of its own; resolve once it is answered. */
function claim(
  headers: Record<string, string>,
  method = "GET",
  to: number = port,
) {
  return new Promise<void>((answered) => {
    const request = http.request({
      port: to,
      host: "127.0.0.1",
      method,
      headers: { "X-Mailpilot-Peer": "10.9.9.9", ...headers },
      agent: false,
    });
    const done = () => answered();
    request.on("response", (response) => response.resume().on("end", done));
    request.on("upgrade", (_response, socket) => {
      socket.destroy();
      done();
    });
    request.on("connect", (_response, socket) => {
      socket.destroy();
      done();
    });
    request.on("error", done);
    request.end();
  });
}

describe("the address the web front reports to the API", () => {
  it.each([
    ["an ordinary request", {}, "GET"],
    [
      "a WebSocket upgrade",
      { Connection: "Upgrade", Upgrade: "websocket" },
      "GET",
    ],
    [
      "a request that waits for 100-continue",
      { Expect: "100-continue" },
      "POST",
    ],
  ])("is the socket's, whatever %s claims", async (_name, headers, method) => {
    seen.length = 0;
    await claim(headers, method);
    expect(seen).toEqual(["127.0.0.1"]);
  });
});

/** A server of its own, listening; closed by the caller. */
function listening(prepare: (server: http.Server) => void) {
  const fresh = http.createServer((request, response) => {
    note(request);
    response.end();
  });
  prepare(fresh);
  return new Promise<http.Server>((ready) =>
    fresh.listen(0, "127.0.0.1", () => ready(fresh)),
  );
}
const portOf = (one: http.Server) => (one.address() as AddressInfo).port;

describe("what the previous patch covered and a channel alone would not", () => {
  it("an upgrade that is the very first thing a server receives", async () => {
    const fresh = await listening((one) =>
      one.on("upgrade", (request, socket) => {
        note(request);
        socket.end("HTTP/1.1 403 Forbidden\r\n\r\n");
      }),
    );
    seen.length = 0;
    await claim(
      { Connection: "Upgrade", Upgrade: "websocket" },
      "GET",
      portOf(fresh),
    );
    fresh.close();
    expect(seen).toEqual(["127.0.0.1"]);
  });

  it("a listener for upgrades added once the server listens, as Next.js does", async () => {
    const fresh = await listening(() => undefined);
    fresh.on("upgrade", (request, socket) => {
      note(request);
      socket.end("HTTP/1.1 403 Forbidden\r\n\r\n");
    });
    seen.length = 0;
    await claim(
      { Connection: "Upgrade", Upgrade: "websocket" },
      "GET",
      portOf(fresh),
    );
    fresh.close();
    expect(seen).toEqual(["127.0.0.1"]);
  });

  it("a CONNECT handed to a server that proxies it", async () => {
    const fresh = await listening((one) =>
      one.on("connect", (request, socket) => {
        note(request);
        socket.end("HTTP/1.1 403 Forbidden\r\n\r\n");
      }),
    );
    seen.length = 0;
    await claim({}, "CONNECT", portOf(fresh));
    fresh.close();
    expect(seen).toEqual(["127.0.0.1"]);
  });

  const refuse = (
    request: IncomingMessage,
    socket: import("node:stream").Duplex,
  ) => {
    note(request);
    socket.end("HTTP/1.1 403 Forbidden\r\n\r\n");
  };
  const upgrade = { Connection: "Upgrade", Upgrade: "websocket" };

  it("stays first when the listeners are taken away and put back", async () => {
    const fresh = await listening((one) => one.on("upgrade", refuse));
    fresh.removeAllListeners("upgrade");
    fresh.on("upgrade", refuse);
    seen.length = 0;
    await claim(upgrade, "GET", portOf(fresh));
    fresh.close();
    expect(seen).toEqual(["127.0.0.1"]);
  });

  it("stays first when somebody else asks to be first", async () => {
    const fresh = await listening((one) => one.on("upgrade", () => undefined));
    fresh.prependListener("upgrade", refuse);
    seen.length = 0;
    await claim(upgrade, "GET", portOf(fresh));
    fresh.close();
    expect(seen).toEqual(["127.0.0.1"]);
  });

  it("leaves Node.js answer as it always did when nobody takes upgrades", async () => {
    const fresh = await listening(() => undefined);
    seen.length = 0;
    // Without a listener Node.js treats an upgrade as an ordinary request: answered,
    // and its address reported like any other.
    await claim(upgrade, "GET", portOf(fresh));
    expect(seen).toEqual(["127.0.0.1"]);
    // A listener that comes and goes leaves it so.
    fresh.on("upgrade", refuse);
    fresh.removeListener("upgrade", refuse);
    await new Promise((later) => setImmediate(later));
    expect(fresh.listenerCount("upgrade")).toBe(0);
    expect(fresh.listenerCount("connect")).toBe(0);
    fresh.close();
  });

  it("patches nothing of Node.js", () => {
    expect(Object.hasOwn(http.Server.prototype, "emit")).toBe(false);
  });
});
