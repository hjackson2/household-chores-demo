// Offline queue for marks: persisted in localStorage, replayed in order with idempotent clientIds.
(function (root) {
  const KEY = "markQueue.v1";
  function create(storage, send, now = () => new Date().toISOString(), rid = () => Math.random().toString(36).slice(2) + Date.now().toString(36)) {
    const read = () => { try { return JSON.parse(storage.getItem(KEY) || "[]"); } catch { return []; } };
    const write = (q) => storage.setItem(KEY, JSON.stringify(q));
    let flushing = null;
    return {
      list: read, size: () => read().length,
      add(mark) { const q = read(); const item = { ...mark, clientId: mark.clientId || rid(), queuedAt: now() }; q.push(item); write(q); return item; },
      /** send(item) -> {ok:true} | {ok:false, retry:boolean}. Stops at first retryable failure; drops permanent rejects. */
      flush() {
        if (flushing) return flushing;
        flushing = (async () => {
          let sent = 0, dropped = [];
          for (;;) {
            const q = read(); if (!q.length) break;
            let r; try { r = await send(q[0]); } catch { r = { ok: false, retry: true }; }
            if (!r.ok && r.retry) break;
            if (!r.ok) dropped.push({ ...q[0], error: r.error || "rejected" });
            write(read().filter((x) => x.clientId !== q[0].clientId));
            if (r.ok) sent++;
          }
          flushing = null; return { sent, dropped, left: read().length };
        })();
        return flushing;
      },
    };
  }
  root.MarkQueue = { create, KEY };
})(typeof globalThis !== "undefined" ? globalThis : this);
