// Testing-build extras: child avatar + PIN, household close/retention, invite plumbing (flag off), notification preview, safe logs.
import { render as renderNote, TEMPLATES } from "../core/notify.js";
const enc = new TextEncoder();
const hex = (b) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
export const EMOJI = ["🦊", "🐼", "🐯", "🐸", "🦄", "🐙", "🐢", "🦁", "🐨", "🐝", "🚀", "⭐", "⚽", "🎨", "🎸", "🌈"];
export const COLORS = ["#c2412f", "#e07b39", "#d4a017", "#2e8b57", "#1f7a8c", "#3f51b5", "#7e57c2", "#c2185b", "#5d4037", "#455a64"];
export const RETENTION_DAYS = 30; // household data is deleted 30 days after a family closes it (policy allows 30-90)
export const SNAPSHOT_TTL = 90 * 86400; // reset snapshots auto-expire after 90 days
/** PIN hash: PBKDF2-SHA256, 100k iterations, random 16-byte salt. Only the hash and salt are stored. */
export async function hashPin(pin, saltHex) {
  const salt = saltHex ? Uint8Array.from(saltHex.match(/../g).map((h) => parseInt(h, 16))) : crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey("raw", enc.encode(pin), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", salt, iterations: 100000, hash: "SHA-256" }, key, 256);
  return { salt: hex(salt), hash: hex(bits) };
}
const eq = (a, b) => { if (a.length !== b.length) return false; let r = 0; for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i); return r === 0; };
/** Logs with no names, emails, IPs or bodies: route, status and a coarse error class only (item 15). */
export function safeLog(what, info = {}) {
  const clean = {}; for (const [k, v] of Object.entries(info)) if (["route", "status", "kind", "ms"].includes(k)) clean[k] = String(v).replace(/[^\w\/:.-]/g, "").slice(0, 60);
  try { console.log(JSON.stringify({ evt: String(what).slice(0, 40), ...clean })); } catch {}
}
export const kidsView = (hopts, kids) => kids.map((c) => { const k = (hopts.kids || {})[c.id] || {}; return { id: c.id, name: c.name, avatar: { emoji: k.emoji || "⭐", color: k.color || COLORS[0] }, hasPin: !!k.pin }; });

/** Routes. Returns a Response, or null when the path isn't ours. */
export async function extraRoutes(req, env, p, { json, readBody, writer, hid, h, hopts, me, putOpts, wipeHousehold, store }) {
  const km = /^\/api\/kids\/([a-z0-9-]{1,30})\/(profile|pin|pin\/verify)$/.exec(p);
  if (km) {
    const cid = km[1], kid = h && h.children.find((c) => c.id === cid); if (!kid) return json({ error: "unknown child" }, 404);
    const kids = { ...(hopts.kids || {}) }, k = { ...(kids[cid] || {}) };
    if (km[2] === "pin/verify" && req.method === "POST") { // shared-tablet profile switch; any signed-in household member
      const b = (await readBody(req)) || {}, lk = `pinfail:${hid}:${cid}`, fails = +((await env.KV.get(lk)) || 0);
      if (!k.pin) return json({ ok: true, noPin: true });
      if (fails >= 5) return json({ error: "Too many tries. Wait 15 minutes or ask a guardian." }, 429);
      const ok = /^\d{4}$/.test(String(b.pin || "")) && eq((await hashPin(String(b.pin), k.pin.salt)).hash, k.pin.hash);
      if (!ok) { await env.KV.put(lk, String(fails + 1), { expirationTtl: 900 }); return json({ error: "Wrong PIN" }, 403); }
      await env.KV.delete(lk); return json({ ok: true });
    }
    if (!writer) return json({ error: "guardians only" }, 403);
    if (km[2] === "profile" && req.method === "PUT") {
      const b = (await readBody(req)) || {};
      if (b.emoji != null && !EMOJI.includes(b.emoji)) return json({ error: "pick an avatar from the list" }, 400);
      if (b.color != null && !COLORS.includes(b.color)) return json({ error: "pick a colour from the list" }, 400);
      if (b.emoji) k.emoji = b.emoji; if (b.color) k.color = b.color;
    } else if (km[2] === "pin" && req.method === "PUT") {
      const b = (await readBody(req)) || {}; if (!/^\d{4}$/.test(String(b.pin || ""))) return json({ error: "PIN must be exactly 4 digits" }, 400);
      if (/^(\d)\1{3}$/.test(b.pin) || ["1234", "4321", "0123"].includes(b.pin)) return json({ error: "Pick a less obvious PIN" }, 400);
      k.pin = await hashPin(String(b.pin));
    } else if (km[2] === "pin" && req.method === "DELETE") delete k.pin;
    else return json({ error: "bad request" }, 400);
    kids[cid] = k; await putOpts({ kids });
    return json({ ok: true, kid: kidsView({ kids }, [kid])[0] });
  }
  if (p === "/api/household/close") { // item 16: close -> data deleted after RETENTION_DAYS
    if (!writer) return json({ error: "guardians only" }, 403); if (!hid) return json({ error: "no household" }, 409);
    if (req.method === "POST") {
      const b = (await readBody(req)) || {}; if (b.confirm !== "CLOSE") return json({ error: "Type CLOSE exactly." }, 400);
      const at = new Date(Date.now() + RETENTION_DAYS * 864e5).toISOString();
      await env.KV.put("closing:" + hid, JSON.stringify({ hid, deleteAfter: at, by: me.email })); await putOpts({ closing: at });
      return json({ ok: true, deleteAfter: at });
    }
    if (req.method === "DELETE") { await env.KV.delete("closing:" + hid); await putOpts({ closing: null }); return json({ ok: true }); }
  }
  if (p === "/api/invites") { // item 9: plumbing only; flag off in the deploy and NO email sender exists
    if (env.INVITES !== "1") return new Response("Not found", { status: 404 });
    if (!writer) return json({ error: "guardians only" }, 403);
    const b = (await readBody(req)) || {}, email = String(b.email || "").trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/.test(email)) return json({ error: "enter a valid email" }, 400);
    const tok = hex(crypto.getRandomValues(new Uint8Array(24))), th = hex(await crypto.subtle.digest("SHA-256", enc.encode(tok)));
    await store.run(`INSERT INTO invites (id,household_id,email,role,token_hash,expires_at,created_by,status,created_at) VALUES (?,?,?,?,?,?,?,'stored',?)`,
      "i_" + tok.slice(0, 12), hid, email, "guardian", th, new Date(Date.now() + 7 * 864e5).toISOString(), me.email, new Date().toISOString());
    return json({ ok: true, sent: false, note: "Not emailed. Share the link yourself; sign-in still needs the account owner to add the email to Access.", link: `/invite/${tok}` });
  }
  if (p === "/api/notifications/preview" && req.method === "GET") { // item 13: text-only previews; nothing is sent
    if (!writer) return json({ error: "guardians only" }, 403);
    const child = (h && h.children[0] && h.children[0].name) || "Your child";
    return json({ sending: false, previews: Object.keys(TEMPLATES).map((k) => renderNote(k, { child, chore: "Dishes", due: "Wednesday", done: 3, total: 5, tally: "13 of 15" })) });
  }
  return null;
}
/** Daily cron: delete households whose close period has passed (item 16). */
export async function sweepClosed(env, wipeHousehold, store) {
  let cursor, n = 0;
  do { const l = await env.KV.list({ prefix: "closing:", cursor }); cursor = l.list_complete ? null : l.cursor;
    for (const k of l.keys) { const r = JSON.parse((await env.KV.get(k.name)) || "null"); if (r && Date.parse(r.deleteAfter) <= Date.now()) { await wipeHousehold(env, store, r.hid); await env.KV.delete(k.name); n++; } }
  } while (cursor);
  safeLog("retention-sweep", { kind: String(n) }); return n;
}
