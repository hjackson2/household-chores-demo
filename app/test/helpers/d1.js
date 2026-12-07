// Minimal Cloudflare D1 API shim over node:sqlite (local demo harness only; nothing here talks to Cloudflare).
import { DatabaseSync } from "node:sqlite"; import fs from "node:fs"; // built-in SQLite (Node 22.5+); no native modules to compile
const ROOT = new URL("../../", import.meta.url);
export function d1() {
  const db = new DatabaseSync(":memory:"); db.exec("PRAGMA foreign_keys = ON");
  for (const f of ["0001_schema", "0003_alerts", "0004_child_logins", "0005_child_pins"]) db.exec(fs.readFileSync(new URL(`migrations/${f}.sql`, ROOT), "utf8"));
  const rd = (s) => s.columns().length > 0; const norm = (a) => a.map((v) => (v === undefined ? null : typeof v === "boolean" ? (v ? 1 : 0) : v));
  const stmt = (sql, args = []) => ({
    sql, args, bind: (...a) => stmt(sql, a),
    first: async () => { const s = db.prepare(sql); return rd(s) ? s.get(...norm(args)) ?? null : (s.run(...norm(args)), null); },
    all: async () => { const s = db.prepare(sql); return { results: rd(s) ? s.all(...norm(args)) : (s.run(...norm(args)), []), success: true }; },
    run: async () => { const s = db.prepare(sql); const r = rd(s) ? (s.all(...norm(args)), { changes: 0 }) : s.run(...norm(args)); return { success: true, meta: { changes: r.changes } }; },
    _exec: () => { const s = db.prepare(sql); return rd(s) ? { results: s.all(...norm(args)) } : (s.run(...norm(args)), { results: [] }); },
  });
  return { raw: db, prepare: (sql) => stmt(sql), batch: async (list) => db.transaction(() => list.map((s) => s._exec()))(), exec: async (sql) => db.exec(sql) };
}
