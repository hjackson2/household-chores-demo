// Per-household live sync. SQLite-backed Durable Object class (Workers Free compatible) using the WebSocket Hibernation API:
// idle sockets cost no duration; ping/pong is answered by the runtime (auto-response), not by JS.
export class HouseholdLive {
  constructor(state) { this.state = state; try { state.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong")); } catch {} }
  async fetch(req) {
    const u = new URL(req.url);
    if (u.pathname === "/broadcast" && req.method === "POST") {
      const msg = await req.text(); let n = 0;
      for (const ws of this.state.getWebSockets()) { try { ws.send(msg); n++; } catch {} }
      return new Response(String(n));
    }
    if (req.headers.get("Upgrade") !== "websocket") return new Response("expected websocket", { status: 426 });
    const pair = new WebSocketPair(); const [client, server] = Object.values(pair);
    this.state.acceptWebSocket(server);
    return new Response(null, { status: 101, webSocket: client });
  }
  webSocketMessage() {} // clients only listen
  webSocketClose(ws, code) { try { ws.close(code, "bye"); } catch {} }
  webSocketError() {}
}
/** Tell every open screen in this household to refetch. Never blocks or fails the write. */
export function notify(env, ectx, hid, childId) {
  if (!env.LIVE || !hid) return;
  const stub = env.LIVE.get(env.LIVE.idFromName(hid));
  const p = stub.fetch("https://live/broadcast", { method: "POST", body: JSON.stringify({ type: "changed", child: childId || null, at: Date.now() }) }).catch(() => {});
  if (ectx && ectx.waitUntil) ectx.waitUntil(p);
}
