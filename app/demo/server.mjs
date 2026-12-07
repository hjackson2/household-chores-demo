// Local-only demo server (http://localhost:8799). In-memory SQLite + in-memory KV: nothing is stored, deployed or sent anywhere.
// Identity comes from ?as=guardian|sam|jordan (harness only; the real deploy uses Cloudflare Access instead).
import http from "node:http"; import W, { PairingDO } from "../dist/worker.js"; import { d1 } from "../test/helpers/d1.js"; import { seed, PEOPLE, HID, NOW } from "./seed.mjs";
const PORT = Number(process.env.PORT || 8799), KEY = "demo-only-session-key-not-a-secret-0000";
const DB = d1(); const mem = new Map();
const KV = { get: async (k) => mem.get(k) ?? null, put: async (k, v) => mem.set(k, v), delete: async (k) => mem.delete(k),
  list: async ({ prefix = "" } = {}) => ({ keys: [...mem.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name })), list_complete: true }) };
const doStore = new Map(); let doChain = Promise.resolve(), pairDO = null;
const PAIRING = { idFromName: () => "pairing", get: () => ({ fetch: (u, init) => (doChain = doChain.then(() => pairDO.fetch(new Request(u, init)))) }) };
const baseEnv = { KV, DB, WRITERS: PEOPLE.guardian, READERS: "", CHILD_LOGINS: PEOPLE.sam + "," + PEOPLE.jordan, KID_SESSION_KEY: KEY, KIOSK_PAIRING: "1", PAIRING };
await seed(DB, baseEnv);
const who = { guardian: PEOPLE.guardian, sam: PEOPLE.sam, jordan: PEOPLE.jordan };
http.createServer(async (q, s) => {
  const ck = (q.headers.cookie || "").match(/as=(\w+)/); const u = new URL(q.url, "http://localhost"); const as = u.searchParams.get("as") || (ck && ck[1]) || "guardian";
  if (u.pathname === "/__clock") { DB.raw.prepare("UPDATE households SET demo_now=? WHERE id=?").run(u.searchParams.get("now") || NOW, HID); s.end("ok"); return; }
  const body = await new Promise((r) => { const c = []; q.on("data", (d) => c.push(d)); q.on("end", () => r(Buffer.concat(c))); });
  const req = new Request("http://localhost:" + PORT + q.url, { method: q.method, headers: q.headers, body: ["GET", "HEAD"].includes(q.method) ? undefined : body });
  const env = { ...baseEnv, __identity: () => who[as] };
  pairDO ??= new PairingDO({ storage: { get: async (k) => doStore.get(k), put: async (k, v) => doStore.set(k, v) } }, env);
  const r = await W.fetch(req, env); const h = Object.fromEntries(r.headers); h["set-cookie"] = [...r.headers.getSetCookie().map((c) => c.replace("; Secure", "")), "as=" + as];
  s.writeHead(r.status, h); s.end(Buffer.from(await r.arrayBuffer()));
}).listen(PORT, "127.0.0.1", () => console.log("Chores demo (fictional Rivera household) on http://localhost:" + PORT));
