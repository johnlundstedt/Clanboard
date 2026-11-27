import { WebSocketServer } from "ws";

// Node-container WebSocket transport only. Portable change notifications live
// in src/web/events.js (change log + ws hook); this file is never imported by
// the future Workers entry.

let wss = null;

export function setupRealtime(server, authenticate = null) {
  wss = new WebSocketServer({
    server,
    verifyClient: authenticate
      ? async (info, done) => {
          try {
            const clanId = await authenticate(info.req.headers?.cookie ?? null);
            if (!clanId) {
              done(false, 401, "Unauthorized");
              return;
            }
            info.req.clanId = clanId;
            done(true);
          } catch {
            done(false, 500, "Authentication error");
          }
        }
      : undefined,
  });
  wss.on("connection", (socket, req) => {
    socket.clanId = req.clanId ?? null;
    socket.isAlive = true;
    socket.on("pong", () => { socket.isAlive = true; });
  });

  const interval = setInterval(() => {
    for (const socket of wss.clients) {
      if (!socket.isAlive) {
        socket.terminate();
        continue;
      }
      socket.isAlive = false;
      socket.ping();
    }
  }, 30000);
  wss.on("close", () => clearInterval(interval));
}

export function closeRealtime() {
  if (!wss) return;
  wss.close();
  wss = null;
}

// Broadcast a change only to sockets authenticated for its clan. `table` is
// used by clients to decide which cached data to invalidate.
export function broadcast(table, payload = {}) {
  if (!wss) return;
  const msg = JSON.stringify({ type: "change", table, ...payload });
  for (const socket of wss.clients) {
    if (payload.clanId != null && socket.clanId !== payload.clanId) continue;
    if (socket.readyState === 1) socket.send(msg);
  }
}
