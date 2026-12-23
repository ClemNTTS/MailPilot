// The address the API is told, seen through the real Next.js server of this build.
//
//   API_INTERNAL_URL=http://127.0.0.1:39001/api/v1 NEXT_OUTPUT=standalone npm run build
//   node scripts/peer-address-through-next.mjs
//
// Starts the standalone server the image starts, with peer-address.cjs loaded the same
// way, in front of a stand-in API that notes the header it receives. A visitor claims
// an address of their own in an ordinary request, in a WebSocket upgrade sent before
// anything else, and in a request that waits for 100-continue. Fails if the stand-in
// API ever reads the claimed address, or never reads the real one. It is the check to
// look at when Next.js or Node.js changes version.
import { spawn } from "node:child_process";
import http from "node:http";
import net from "node:net";
import { fileURLToPath } from "node:url";

const WEB = 39000;
const API = 39001;
const CLAIMED = "10.9.9.9";
const HERE = ["127.0.0.1", "::ffff:127.0.0.1", "::1"];
const root = fileURLToPath(new URL("..", import.meta.url));

const read = [];
const note = (request) => read.push(request.headers["x-mailpilot-peer"]);
const api = http.createServer((request, response) => {
  note(request);
  request.resume();
  response.end("{}");
});
api.on("upgrade", (request, socket) => {
  note(request);
  socket.end("HTTP/1.1 403 Forbidden\r\n\r\n");
});
await new Promise((ready) => api.listen(API, "127.0.0.1", ready));

const web = spawn(
  process.execPath,
  ["--require", "./peer-address.cjs", ".next/standalone/server.js"],
  {
    cwd: root,
    env: { ...process.env, PORT: String(WEB), HOSTNAME: "127.0.0.1" },
    stdio: ["ignore", "pipe", "inherit"],
  },
);
const finish = (code, message) => {
  console.log(message);
  web.kill();
  api.close();
  process.exit(code);
};
setTimeout(
  () => finish(1, "The Next.js server did not answer in time."),
  60_000,
);
await new Promise((ready) =>
  web.stdout.on("data", (line) => String(line).includes("Ready") && ready()),
);

/** Send raw bytes, resolve with what came back once the other side stops talking. */
const raw = (text) =>
  new Promise((answered) => {
    const socket = net.connect(WEB, "127.0.0.1", () => socket.write(text));
    let got = "";
    socket.on("data", (chunk) => (got += chunk));
    socket.on("close", () => answered(got));
    socket.on("error", () => answered(got));
    setTimeout(() => socket.destroy(), 3000);
  });
const head = (first, more = "") =>
  `${first} HTTP/1.1\r\nHost: 127.0.0.1:${WEB}\r\nX-Mailpilot-Peer: ${CLAIMED}\r\n${more}`;

// First of all: nothing has reached this server yet.
await raw(
  head("GET /api/v1/setup", "Connection: Upgrade\r\nUpgrade: websocket\r\n") +
    "Sec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n",
);
const upgrades = read.length;
await raw(head("GET /api/v1/setup", "Connection: close\r\n") + "\r\n");
await raw(
  head(
    "POST /api/v1/setup",
    "Connection: close\r\nExpect: 100-continue\r\nContent-Length: 2\r\n",
  ) + "\r\n{}",
);

console.log(
  `upgrade proxied: ${upgrades > 0}; the API read: ${JSON.stringify(read)}`,
);
if (read.includes(CLAIMED))
  finish(1, "The API was told the address the visitor claimed.");
if (read.some((address) => !HERE.includes(address)))
  finish(1, "The API was told something that is not the visitor's address.");
if (read.length - upgrades < 2)
  finish(1, "The ordinary requests did not reach the API: nothing was proven.");
finish(
  0,
  "The API is told the address of the visitor's socket, never the one claimed.",
);
