// Cozyla kiosk pairing (feature-flagged OFF unless env.KIOSK_PAIRING === "1").
// One-time 256-bit nonce in KV (24 h TTL); single-use enforced by a Durable Object that serialises every consume.
// Device key: random 256-bit, sent only as an HttpOnly/Secure/SameSite=Strict cookie scoped to /k; KV stores only its SHA-256.
export const PAIR_TTL = 86400, COOKIE = "kdev", COOKIE_MAX_AGE = 400 * 86400, LASTSEEN_EVERY_MS = 10 * 60 * 1000;
export const DEVICE_MAX_AGE_MS = 400 * 86400 * 1000; // server-side cap: a device key stops working 400 days after pairing (rotation keeps the original date)
export const deviceExpired = (d, now = Date.now()) => { const c = Date.parse(d && d.created); return !Number.isFinite(c) || now - c > DEVICE_MAX_AGE_MS; };
const hex = (b) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
export const rand256 = () => hex(crypto.getRandomValues(new Uint8Array(32)));
export const sha256 = async (s) => hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)));
export const enabled = (env) => env.KIOSK_PAIRING === "1";

/** Guardian creates a link. Returns the raw nonce once; KV keeps only its hash. */
export async function createPairing(env, by, label, household) {
  const nonce = rand256(), h = await sha256(nonce);
  const rec = { label: String(label || "Kitchen screen").slice(0, 40), by, household: household || null, created: new Date().toISOString(), expires: new Date(Date.now() + PAIR_TTL * 1000).toISOString() };
  await env.KV.put("pair:" + h, JSON.stringify(rec), { expirationTtl: PAIR_TTL });
  return { nonce, ...rec };
}
// Typed-code pairing (/k/code) removed 2026-10-26: only the one-time link pairs a screen.
/** Durable Object: the single place a nonce can be consumed, so two devices can never both win. */
export class PairingDO {
  constructor(state, env) { this.state = state; this.env = env; }
  async fetch(req) {
    const { hash } = await req.json();
    if (!/^[0-9a-f]{64}$/.test(hash || "")) return Response.json({ ok: false }, { status: 400 });
    // DO input gates: no other request interleaves between these storage ops.
    if (await this.state.storage.get("used:" + hash)) return Response.json({ ok: false, reason: "used" }, { status: 410 });
    const raw = await this.env.KV.get("pair:" + hash);
    if (!raw) return Response.json({ ok: false, reason: "missing" }, { status: 410 });
    const rec = JSON.parse(raw);
    if (Date.parse(rec.expires) < Date.now()) return Response.json({ ok: false, reason: "expired" }, { status: 410 });
    await this.state.storage.put("used:" + hash, Date.now()); // strongly consistent tombstone (KV delete is eventually consistent)
    await this.env.KV.delete("pair:" + hash);
    return Response.json({ ok: true, rec });
  }
}
/** Read-only check that a link is still unused and unexpired (never consumes). */
export async function pairingPending(env, nonce) {
  if (!/^[0-9a-f]{64}$/.test(nonce || "")) return false;
  const raw = await env.KV.get("pair:" + (await sha256(nonce))); if (!raw) return false;
  try { return Date.parse(JSON.parse(raw).expires) >= Date.now(); } catch { return false; }
}
// Link-preview / safe-link / scanner user agents: never allowed to redeem (they shouldn't POST, but be explicit).
const PREVIEW_UA = /(bot|crawler|spider|preview|slurp|facebookexternalhit|whatsapp|telegram|slack|discord|skype|safelinks|microsoft office|googleimageproxy|google-safety|feedfetcher|linkedin|twitter|embedly|curl|wget|python-requests|go-http-client)/i;
export const isPreviewAgent = (ua) => !ua || PREVIEW_UA.test(ua);
export async function consumePairing(env, nonce) {
  if (!/^[0-9a-f]{64}$/.test(nonce || "") || !env.PAIRING) return null; // no DO bound -> fail closed
  const h = await sha256(nonce), stub = env.PAIRING.get(env.PAIRING.idFromName("pairing"));
  const r = await stub.fetch("https://do/consume", { method: "POST", body: JSON.stringify({ hash: h }) });
  if (!r.ok) return null;
  return (await r.json()).rec;
}

export async function registerDevice(env, rec) {
  const key = rand256(), h = await sha256(key), id = crypto.randomUUID(), now = new Date().toISOString();
  await env.KV.put("device:" + h, JSON.stringify({ id, label: rec.label, household: rec.household || null, created: now, lastSeen: now, pairedBy: rec.by }));
  const idx = JSON.parse((await env.KV.get("devices")) || "[]"); idx.push({ id, hash: h }); await env.KV.put("devices", JSON.stringify(idx));
  return { key, id };
}
export const deviceCookie = (key) => `${COOKIE}=${key}; Path=/k; Max-Age=${COOKIE_MAX_AGE}; HttpOnly; Secure; SameSite=Strict`;
export const clearCookie = () => `${COOKIE}=; Path=/k; Max-Age=0; HttpOnly; Secure; SameSite=Strict`;

/** Returns the device record or null (fail closed). */
export async function deviceFrom(req, env) {
  const m = /(?:^|;\s*)kdev=([0-9a-f]{64})(?:;|$)/.exec(req.headers.get("cookie") || "");
  if (!m) return null;
  const h = await sha256(m[1]), raw = await env.KV.get("device:" + h);
  if (!raw) return null;
  const d = JSON.parse(raw);
  if (deviceExpired(d)) return null; // fail closed after 400 days
  if (Date.now() - Date.parse(d.lastSeen) > LASTSEEN_EVERY_MS) { d.lastSeen = new Date().toISOString(); await env.KV.put("device:" + h, JSON.stringify(d)); }
  return d;
}
/** Rotate this device's key: new key issued, old one stops working at once. */
export async function rotateDevice(env, req) {
  const m = /(?:^|;\s*)kdev=([0-9a-f]{64})(?:;|$)/.exec(req.headers.get("cookie") || ""); if (!m) return null;
  const oh = await sha256(m[1]), raw = await env.KV.get("device:" + oh); if (!raw) return null;
  const d = JSON.parse(raw); if (deviceExpired(d)) return null;
  const key = rand256(), nh = await sha256(key);
  await env.KV.put("device:" + nh, JSON.stringify({ ...d, rotated: new Date().toISOString() })); await env.KV.delete("device:" + oh);
  const idx = JSON.parse((await env.KV.get("devices")) || "[]").map((x) => x.id === d.id ? { id: d.id, hash: nh } : x); await env.KV.put("devices", JSON.stringify(idx));
  return { key };
}
export async function listDevices(env, household) {
  const idx = JSON.parse((await env.KV.get("devices")) || "[]"), out = [];
  for (const { id, hash } of idx) { const raw = await env.KV.get("device:" + hash); if (raw) { const d = JSON.parse(raw); if (!household || d.household === household) out.push({ id, label: d.label, created: d.created, lastSeen: d.lastSeen, rotated: d.rotated || null }); } }
  return out;
}
export async function revokeDevice(env, id) {
  const idx = JSON.parse((await env.KV.get("devices")) || "[]"), hit = idx.find((x) => x.id === id);
  if (!hit) return false;
  await env.KV.delete("device:" + hit.hash); await env.KV.put("devices", JSON.stringify(idx.filter((x) => x.id !== id)));
  return true;
}
/** Kiosk-only view of the state: no emails, history, comments, misses or photos. */
export function kioskView(st) {
  const { week, weekStart, days, chores, rules, kiosk, now, today, version, example, syncedAt, excusedToday } = st;
  return { me: { role: "kiosk", name: "Kitchen screen" }, week, weekStart, days, chores: chores.map((c) => ({ name: c.name, chore: c.chore, slot: c.slot, group: c.group, time: c.time, days: c.days })),
    rules, kiosk, now, today, version, example, syncedAt, excusedToday: excusedToday || null, weeks: [], comments: [], history: [], misses: [], newThisWeek: [] };
}
