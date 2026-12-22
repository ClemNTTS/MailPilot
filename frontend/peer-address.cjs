// Loaded before the server (see the Dockerfile): writes, on every request, the address of
// the socket it came through. Next.js forwards the visitor's own X-Forwarded-For to the
// API as it is, so that header proves nothing; this one is written over whatever the
// visitor sent, and the API believes it (backend/app/visitor.py).
const http = require("http");

// Every event that hands a request to the server: an upgrade is proxied to the API too.
const WITH_A_REQUEST = new Set([
  "request",
  "upgrade",
  "connect",
  "checkContinue",
  "checkExpectation",
]);

const emit = http.Server.prototype.emit;
http.Server.prototype.emit = function (event, request, ...rest) {
  if (WITH_A_REQUEST.has(event) && request && request.headers) {
    request.headers["x-mailpilot-peer"] = request.socket.remoteAddress || "";
  }
  return emit.call(this, event, request, ...rest);
};
