// Loaded before the server (see the Dockerfile): writes, on every request, the address of
// the socket it came through. Next.js forwards the visitor's own X-Forwarded-For to the
// API as it is, so that header proves nothing; this one is written over whatever the
// visitor sent, and the API believes it (backend/app/visitor.py).
//
// Only public Node.js interfaces, nothing of Next.js and nothing patched:
// - the diagnostics channel `http.server.request.start`, published for every request a
//   server is about to hand over ('request', 'checkContinue', 'checkExpectation');
// - the tracing channel `net.server.listen`, published when a server starts
//   listening, to watch who listens for what the other channel does not see: 'upgrade'
//   and 'connect', which are proxied to the API too. As soon as somebody listens for
//   one of them, this file listens first; when nobody does any more, it stops, because
//   listening changes what Node.js does with such a request.
const diagnostics = require("node:diagnostics_channel");
const http = require("node:http");

const HEADER = "x-mailpilot-peer";
const watched = new WeakSet();

function report(request) {
  request.headers[HEADER] = request.socket.remoteAddress || "";
}

const EVENTS = ["upgrade", "connect"];

function first(request) {
  report(request);
}

// Called before the next request can be read (process.nextTick runs ahead of any
// input): whatever was just added or removed, this file is first or not there at all.
function settle(server, event) {
  server.removeListener(event, first);
  if (server.listenerCount(event) > 0) server.prependListener(event, first);
}

function watch(server) {
  if (!(server instanceof http.Server) || watched.has(server)) return;
  watched.add(server);
  for (const change of ["newListener", "removeListener"])
    server.on(change, (event, listener) => {
      if (EVENTS.includes(event) && listener !== first)
        process.nextTick(settle, server, event);
    });
  for (const event of EVENTS) settle(server, event);
}

diagnostics.tracingChannel("net.server.listen").subscribe({
  asyncStart: ({ server }) => watch(server),
});
diagnostics.subscribe("http.server.request.start", ({ request, server }) => {
  report(request);
  // A server that was listening before this file was loaded.
  watch(server);
});
