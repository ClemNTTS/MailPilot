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
function claim(headers: Record<string, string>, method = "GET") {
  return new Promise<void>((answered) => {
    const request = http.request({
      port,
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
