// Loaded before the server (see the Dockerfile): writes, on every request, the address of
// the socket it came through. Next.js forwards the visitor's own X-Forwarded-For to the
// API as it is, so that header proves nothing; this one is written over whatever the
// visitor sent, and the API believes it (backend/app/visitor.py).
//
// Only public Node.js interfaces, nothing of Next.js and nothing patched:
// - the diagnostics channel `http.server.request.start`, published for every request a
//   server is about to hand over ('request', 'checkContinue', 'checkExpectation');
// - the tracing channel `net.server.listen`, published when a server starts
//   listening, to stand first in line for what the other channel does not see:
//   'upgrade' and 'connect', which are proxied to the API too.
const diagnostics = require("node:diagnostics_channel");
const http = require("node:http");

const HEADER = "x-mailpilot-peer";
const watched = new WeakSet();

function report(request) {
  request.headers[HEADER] = request.socket.remoteAddress || "";
}

// Listening for these events changes what Node.js does with them: it hands over the
// socket instead of answering by itself. When nobody else listens, close it as Node.js
// would have.
function first(event) {
  return function (request, socket) {
    report(request);
    if (this.listenerCount(event) === 1) socket.destroy();
  };
}

function watch(server) {
  if (!(server instanceof http.Server) || watched.has(server)) return;
  watched.add(server);
  server.prependListener("upgrade", first("upgrade"));
  server.prependListener("connect", first("connect"));
}

diagnostics.tracingChannel("net.server.listen").subscribe({
  asyncStart: ({ server }) => watch(server),
});
diagnostics.subscribe("http.server.request.start", ({ request, server }) => {
  report(request);
  // A server that was listening before this file was loaded.
  watch(server);
});
