// Child check-off with guardian review + child PIN sign-in.
// - Child marks are "Pending" (code R): not done, not a miss, until a guardian confirms. Today only.
// - PIN sign-in under /kid/* (the only paths with an Access bypass). Signed HttpOnly cookie scoped to Path=/kid, one child, child rights only.
//   The cookie is NEVER read outside /kid/*, so guardian routes (behind Access) can't be reached with it.
import { foldLog, settingsFor, activeChores, cell, weekOf, computeWeeks } from "../core/rules.js";
import { notifyGuardians } from "./alerts.js";
import { safeLog } from "./extras.js";

const enc = new TextEncoder();
const hex = (b) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
const unhex = (h) => Uint8Array.from(h.match(/../g).map((x) => parseInt(x, 16)));
const b64u = (u8) => btoa(String.fromCharCode(...u8)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const b64uDec = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4)), (c) => c.charCodeAt(0));
const eq = (a, b) => { if (a.length !== b.length) return false; let r = 0; for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i); return r === 0; };
export const PIN_ITER = 20000, MAX_FAILS = 5, LOCK_MS = 15 * 60e3, LONG_LOCK_MS = 24 * 3600e3, LONG_AFTER = 3, SESSION_S = 30 * 86400, COOKIE = "kid_s";

async function subKey(env, purpose) {
  const s = env.KID_SESSION_KEY; if (!s || String(s).length < 32) return null; // PIN sign-in is off without the secret
  const base = await crypto.subtle.importKey("raw", enc.encode(String(s)), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const raw = await crypto.subtle.sign("HMAC", base, enc.encode(purpose));
  return crypto.subtle.importKey("raw", raw, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
}
export const kidPinEnabled = (env) => !!env.KID_SESSION_KEY && String(env.KID_SESSION_KEY).length >= 32;
/** PIN rules: 4-6 digits, not one repeated digit, not a straight run (1234, 9876, 012345...). */
export function pinProblem(pin) {
  pin = String(pin ?? "");
  if (!/^\d{4,6}$/.test(pin)) return "The PIN must be 4 to 6 digits.";
  if (/^(\d)\1+$/.test(pin)) return "Pick a less obvious PIN (not all the same digit).";
  const d = [...pin].map(Number), up = d.every((x, i) => !i || x === (d[i - 1] + 1) % 10), dn = d.every((x, i) => !i || x === (d[i - 1] + 9) % 10);
  if (up || dn) return "Pick a less obvious PIN (not a straight run like 1234).";
  return "";
}
/** PBKDF2-SHA256 (random 16-byte salt) then HMAC with a pepper derived from the Worker secret. Only salt + hash are stored. */
export async function pinHash(env, pin, saltHex, iterations = PIN_ITER) {
  const pep = await subKey(env, "pin-pepper:v1"); if (!pep) throw new Error("PIN sign-in is not configured");
  const salt = saltHex ? unhex(saltHex) : crypto.getRandomValues(new Uint8Array(16));
  const k = await crypto.subtle.importKey("raw", enc.encode(String(pin)), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", salt, iterations, hash: "SHA-256" }, k, 256);
  return { salt: hex(salt), hash: hex(await crypto.subtle.sign("HMAC", pep, bits)), iterations };
}
export async function signSession(env, payload) {
  const k = await subKey(env, "session:v1"), body = b64u(enc.encode(JSON.stringify(payload)));
  return body + "." + b64u(new Uint8Array(await crypto.subtle.sign("HMAC", k, enc.encode(body))));
}
export async function readSession(env, req) {
  try {
    const m = new RegExp("(?:^|;\\s*)" + COOKIE + "=([^;]*)").exec(req.headers.get("cookie") || ""); if (!m) return null;
    const [body, sig] = decodeURIComponent(m[1]).split("."); if (!body || !sig) return null;
    const k = await subKey(env, "session:v1"); if (!k) return null;
    const want = b64u(new Uint8Array(await crypto.subtle.sign("HMAC", k, enc.encode(body))));
    if (!eq(want, sig)) return null;
    const p = JSON.parse(new TextDecoder().decode(b64uDec(body)));
    if (!p || typeof p.h !== "string" || typeof p.c !== "string" || !(p.exp * 1000 > Date.now())) return null;
    return p;
  } catch { return null; }
}
const cookieHdr = (v, maxAge) => `${COOKIE}=${v}; Path=/kid; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;

// ---------- child check-off (shared by the Google/Access child sign-in and the PIN session) ----------
/** b: {date, group}. action: "mark" | "undo". k: {store, hid, h, child, cs, adapter, me, email, today, validateMark, loadTimeline}. */
export async function childCheck(k, b, action, env, ectx, after) {
  if (!b || typeof b.group !== "string" || b.group === "Note") return { status: 400, body: { error: "unknown chore" } };
  if (b.date !== k.today) return { status: 400, body: { error: "today-only", message: "You can only check off today's chores." } };
  const v = await k.validateMark({ date: b.date, group: b.group, status: "Pass" }, k.cs, k.adapter); if (v.error) return { status: v.status || 400, body: v };
  const timeline = await k.loadTimeline(k.cs), s = settingsFor(timeline, weekOf(b.date)), chore = activeChores(s).find((c) => c.name === b.group);
  const log = await k.adapter.readLog(), { daily } = foldLog(log), cur = cell(daily, b.date, chore, s, k.child && k.child.id);
  const ts = new Date().toISOString();
  if (action === "mark") {
    if (cur === "R") return { status: 200, body: { ok: true, already: true, state: "pending" } };
    if (cur === "P") return { status: 409, body: { error: "This one is already confirmed done." } };
    if (cur === "E") return { status: 409, body: { error: "This one is excused today." } };
    if (cur !== "" && cur !== "F") return { status: 400, body: { error: "This chore doesn't count today." } };
    await k.cs.appendLog({ date: b.date, group: b.group, status: "Pending", by: k.me.name, comment: "", ts }, k.email, "child");
    const n = log.filter((e) => e.date === b.date && e.group === b.group && e.status === "Pending").length + 1;
    if (n <= 3) { // at most 3 alerts per chore per day, even if she undoes and re-marks
      const r = await k.store.run(`INSERT OR IGNORE INTO alert_sent (household_id,child_id,day,item,type,audience,sent_at) VALUES (?,?,?,?,?,?,?)`, k.hid, k.child.id, b.date, b.group, "review" + n, "guardians", ts).catch(() => null);
      if (r && r.meta && r.meta.changes) { const p = notifyGuardians(env, k.store, k.hid, k.h, { title: "Ready for review", body: `${k.child.name} marked ${b.group} done. Tap to review.`, tag: `review:${k.child.id}:${b.group}:${b.date}`, url: "/?review=1" });
        if (ectx && ectx.waitUntil) ectx.waitUntil(p); else await p; }
    }
    await after(); safeLog("child-mark", { route: "mark", status: 200 });
    return { status: 200, body: { ok: true, state: "pending" } };
  }
  if (action === "undo") {
    if (cur !== "R") return { status: 409, body: { error: "Only a mark that's still waiting for review can be undone." } };
    await k.cs.appendLog({ date: b.date, group: b.group, status: "Clear", by: k.me.name, comment: "", ts }, k.email, "child");
    await after(); return { status: 200, body: { ok: true, state: "undone" } };
  }
  return { status: 400, body: { error: "bad action" } };
}

/** Guardian review list for one household: every item still waiting, any date, every child. */
export async function pendingFor(store, hid, h) {
  const out = [];
  for (const c of h.children) {
    const log = await store.child(hid, c.id).readLog();
    for (const r of foldLog(log).reviews) if (r.state === "pending") out.push({ childId: c.id, child: c.name, ...r });
  }
  return out.sort((a, b) => a.date.localeCompare(b.date) || a.ts.localeCompare(b.ts));
}
/** Guardian action on one pending item: confirm (counts as done), sendback (not done again, note shown to the child), missed (counts as a miss). */
export async function reviewAction(k, b) {
  const c = b && k.h.children.find((x) => x.id === b.child); if (!c) return { status: 404, body: { error: "unknown child" } };
  if (!["confirm", "sendback", "missed"].includes(b.action)) return { status: 400, body: { error: "action must be confirm, sendback or missed" } };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(b.date || "") || typeof b.group !== "string") return { status: 400, body: { error: "bad item" } };
  const cs = k.store.child(k.hid, c.id), log = await cs.readLog(), r = foldLog(log);
  if (!(r.daily[b.date] && r.daily[b.date][b.group] === "R")) return { status: 409, body: { error: "This item isn't waiting for review any more." } };
  const note = String(b.note || "").slice(0, 300), ts = new Date().toISOString();
  const status = b.action === "confirm" ? "Pass" : b.action === "missed" ? "Fail" : "SentBack";
  await cs.appendLog({ date: b.date, group: b.group, status, by: k.me.name, comment: note || (b.action === "confirm" ? "Confirmed" : ""), ts }, k.me.email, "review");
  await k.store.audit(k.hid, "review", k.me, { child: c.id, date: b.date, chore: b.group, action: b.action, note: !!note }, c.id);
  return { status: 200, body: { ok: true, child: c, result: b.action } };
}

// ---------- /kid/* : PIN login page, kid app shell, kid API (Access bypass covers exactly /kid and /kid/*) ----------
const KID_STATIC = { "/kid/app.js": "/app.js", "/kid/app.css": "/app.css", "/kid/queue.js": "/queue.js", "/kid/help.js": "/help.js", "/kid/chores.js": "/chores.js", "/kid/help.json": "/help.json", "/kid/icon-192.png": "/icon-192.png", "/kid/apple-touch-icon.png": "/apple-touch-icon.png" };
const loginPage = (V) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><title>Chores · Sign in</title>
<meta name="theme-color" content="#c2412f"><link rel="manifest" href="/kid/manifest.webmanifest"><link rel="icon" href="/icon-192.png"><link rel="apple-touch-icon" href="/apple-touch-icon.png"><meta name="apple-mobile-web-app-capable" content="yes"><meta name="apple-mobile-web-app-title" content="My Chores">
<link rel="stylesheet" href="/kid/app.css?v=${V}"></head><body><main id="app" style="max-width:440px;margin:0 auto;padding:16px">
<div class="card"><h1 style="margin:0 0 6px">Hi! Who's checking in?</h1><div class="mut">Pick your name, then type your PIN.</div><div id="who" style="display:flex;flex-wrap:wrap;gap:10px;margin:14px 0">Loading…</div>
<form id="f" hidden><label for="pin"><b id="nm"></b>, type your PIN</label><input id="pin" type="password" inputmode="numeric" pattern="[0-9]*" maxlength="6" autocomplete="off" style="font-size:28px;letter-spacing:6px;width:100%;margin:8px 0" aria-label="PIN">
<button class="save" style="width:100%">Sign in</button></form><div id="msg" class="mut" role="status" aria-live="polite" style="margin-top:8px"></div></div>
<div class="mut" style="text-align:center;margin-top:12px">Guardians: sign in at <a href="/">the main app</a>.</div></main>
<script>(()=>{let pick=null;const $=i=>document.getElementById(i),esc=s=>String(s).replace(/[&<>"']/g,c=>"&#"+c.charCodeAt(0)+";");
fetch("/kid/api/profiles",{cache:"no-store"}).then(r=>r.json()).then(j=>{const k=j.profiles||[];$("who").innerHTML=k.length?k.map(p=>'<button type="button" class="seg off" data-id="'+esc(p.id)+'" data-n="'+esc(p.name)+'" style="font-size:20px;padding:12px 18px"><span style="font-size:26px">'+esc(p.emoji)+'</span> '+esc(p.name)+'</button>').join(""):"No PIN sign-in is set up yet. Ask a guardian to set your PIN in Settings."}).catch(()=>$("who").textContent="Can't reach the app. Check the internet and try again.");
document.addEventListener("click",e=>{const b=e.target.closest("button[data-id]");if(!b)return;pick=b.dataset.id;$("nm").textContent=b.dataset.n;$("f").hidden=false;$("pin").value="";$("pin").focus()});
$("f").onsubmit=async e=>{e.preventDefault();$("msg").textContent="Checking…";try{const r=await fetch("/kid/api/login",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({profile:pick,pin:$("pin").value})});const j=await r.json().catch(()=>({}));
if(r.ok){location.replace("/kid/");return}$("pin").value="";$("msg").textContent=j.error||"That didn't work."}catch{$("msg").textContent="Can't reach the app. Try again."}};
if("serviceWorker"in navigator)navigator.serviceWorker.register("/sw.js").catch(()=>{});})();</script></body></html>`;

/** deps: {json, SEC, CSP, ASSETS, VERSION, Store, nowET, buildState, validateMark, loadTimeline, kidsView, notify} */
export async function kidRoutes(req, env, ectx, url, p, d) {
  const { json, SEC } = d, html = (h, extra = {}) => new Response(h, { headers: { ...SEC, "content-security-policy": d.CSP, "content-type": "text/html; charset=utf-8", "cache-control": "no-cache", ...extra } });
  if (req.method === "GET" && KID_STATIC[p]) { const a = d.ASSETS[KID_STATIC[p]];
    return new Response(a.b64 ? Uint8Array.from(atob(a.body), (c) => c.charCodeAt(0)) : a.body, { headers: { ...SEC, "content-type": a.type, "cache-control": "public, max-age=300" } }); }
  if (req.method === "GET" && p === "/kid/manifest.webmanifest") {
    const m = JSON.parse(d.ASSETS["/manifest.webmanifest"].body); Object.assign(m, { id: "/kid/", name: "My Chores", short_name: "My Chores", start_url: "/kid/", scope: "/kid/" });
    return new Response(JSON.stringify(m), { headers: { ...SEC, "content-type": "application/manifest+json", "cache-control": "no-cache" } });
  }
  if (p === "/kid/api/version") return json({ version: d.VERSION });
  const store = new d.Store(env.DB);
  if (p === "/kid/api/profiles" && req.method === "GET") {
    if (!kidPinEnabled(env)) return json({ profiles: [] });
    const rows = await store.all(`SELECT p.household_id hid, p.child_id cid, k.display_name name FROM child_pins p JOIN households h ON h.id=p.household_id JOIN children k ON k.household_id=p.household_id AND k.id=p.child_id WHERE h.kind='live' AND k.archived_at IS NULL ORDER BY k.position`);
    const out = [];
    for (const r of rows) { let o = {}; try { o = JSON.parse((await env.KV.get(`hopts:${r.hid}`)) || "{}"); } catch {} const av = ((o.kids || {})[r.cid]) || {};
      out.push({ id: r.hid + ":" + r.cid, name: String(r.name).split(/\s+/)[0], emoji: av.emoji || "⭐" }); } // first name + avatar only
    return json({ profiles: out });
  }
  // CSRF guard for every state-changing kid call: JSON body + same-origin (a cross-site form can't send either)
  if (req.method === "POST") {
    const o = req.headers.get("origin");
    if (!String(req.headers.get("content-type") || "").startsWith("application/json") || (o && o !== url.origin)) return json({ error: "bad request" }, 400);
  }
  if (p === "/kid/api/login" && req.method === "POST") {
    if (!kidPinEnabled(env)) return json({ error: "PIN sign-in isn't turned on." }, 503);
    let b = null; try { b = await req.json(); } catch {}
    const [hid, cid] = String((b && b.profile) || "").split(":"), pin = String((b && b.pin) || "");
    const row = hid && cid && (await store.first(`SELECT p.* FROM child_pins p JOIN households h ON h.id=p.household_id JOIN children k ON k.household_id=p.household_id AND k.id=p.child_id WHERE p.household_id=? AND p.child_id=? AND h.kind='live' AND k.archived_at IS NULL`, hid, cid));
    if (!row) return json({ error: "Pick your name first." }, 400);
    const nowIso = new Date().toISOString();
    // Count the try BEFORE checking it (atomic), so parallel guesses can't get past the limit.
    const t = await store.first(`UPDATE child_pins SET fails=fails+1 WHERE household_id=? AND child_id=? AND (locked_until IS NULL OR locked_until<=?) RETURNING fails, lockouts`, hid, cid, nowIso);
    if (!t) { const mins = Math.max(1, Math.ceil((Date.parse(row.locked_until) - Date.now()) / 60e3)); safeLog("kid-login", { status: 429 });
      return json({ error: `Too many wrong tries. Try again in ${mins >= 120 ? Math.round(mins / 60) + " hours" : mins + " minutes"}, or ask a guardian.` }, 429); }
    if (t.fails > MAX_FAILS) { await store.run(`UPDATE child_pins SET fails=0, locked_until=? WHERE household_id=? AND child_id=?`, new Date(Date.now() + LOCK_MS).toISOString(), hid, cid); return json({ error: "Too many wrong tries. Try again in 15 minutes, or ask a guardian." }, 429); }
    const got = /^\d{4,6}$/.test(pin) ? await pinHash(env, pin, row.salt, row.iterations) : { hash: "x" };
    if (!eq(got.hash, row.hash)) {
      if (t.fails >= MAX_FAILS) {
        const lockouts = t.lockouts + 1, ms = lockouts >= LONG_AFTER ? LONG_LOCK_MS : LOCK_MS;
        await store.run(`UPDATE child_pins SET fails=0, lockouts=?, locked_until=? WHERE household_id=? AND child_id=?`, lockouts, new Date(Date.now() + ms).toISOString(), hid, cid);
        const h = await store.loadHousehold(hid), kid = h && h.children.find((c) => c.id === cid);
        if (h && kid) { const pr = notifyGuardians(env, store, hid, h, { title: "PIN sign-in locked", body: `Several wrong PIN tries for ${kid.name}. PIN sign-in is paused for ${ms === LOCK_MS ? "15 minutes" : "24 hours"}.`, tag: `pinlock:${cid}:${Date.now()}` });
          if (ectx && ectx.waitUntil) ectx.waitUntil(pr); else await pr; }
        safeLog("kid-login", { status: 429, kind: "lockout" });
        return json({ error: ms === LOCK_MS ? "Too many wrong tries. Try again in 15 minutes, or ask a guardian." : "Too many wrong tries. Ask a guardian to reset your PIN, or try again tomorrow." }, 429);
      }
      safeLog("kid-login", { status: 403 });
      return json({ error: `That PIN isn't right. ${MAX_FAILS - t.fails} ${MAX_FAILS - t.fails === 1 ? "try" : "tries"} left.` }, 403);
    }
    await store.run(`UPDATE child_pins SET fails=0, lockouts=0, locked_until=NULL WHERE household_id=? AND child_id=?`, hid, cid);
    const now = Math.floor(Date.now() / 1000), tok = await signSession(env, { h: hid, c: cid, v: row.session_version, iat: now, exp: now + SESSION_S });
    safeLog("kid-login", { status: 200 });
    return new Response(JSON.stringify({ ok: true }), { headers: { ...SEC, "content-type": "application/json", "cache-control": "no-store", "set-cookie": cookieHdr(tok, SESSION_S) } });
  }
  if (p === "/kid/api/logout" && req.method === "POST") return new Response(JSON.stringify({ ok: true }), { headers: { ...SEC, "content-type": "application/json", "cache-control": "no-store", "set-cookie": cookieHdr("", 0) } });

  // Everything below needs a valid, unrevoked child session.
  const sess = kidPinEnabled(env) ? await readSession(env, req) : null;
  const row = sess && (await store.first(`SELECT p.session_version v FROM child_pins p JOIN households h ON h.id=p.household_id JOIN children k ON k.household_id=p.household_id AND k.id=p.child_id WHERE p.household_id=? AND p.child_id=? AND h.kind='live' AND k.archived_at IS NULL`, sess.h, sess.c));
  const ok = !!(row && row.v === sess.v);
  if (p === "/kid" || p === "/kid/" || p === "/kid/login" || p === "/kid/me") {
    if (!ok || p === "/kid/login") return html(loginPage(d.VERSION), sess && !ok ? { "set-cookie": cookieHdr("", 0) } : {});
    const h = d.ASSETS["/index.html"].body.replace(/"\/(app\.css|app\.js|queue\.js|help\.js|chores\.js)\?/g, '"/kid/$1?').replace(/href="\/manifest\.webmanifest"[^>]*>/, 'href="/kid/manifest.webmanifest">').replace("<title>Household Chores &amp; Allowance</title>", "<title>My Chores</title>");
    return html(h);
  }
  if (!p.startsWith("/kid/api/")) return new Response("Not found", { status: 404, headers: SEC });
  if (!ok) return json({ error: "signed out", signin: "/kid/" }, 401);
  const h = await store.loadHousehold(sess.h), child = h && h.children.find((c) => c.id === sess.c);
  if (!h || !child || !h.configured) return json({ error: "setup needed" }, 409);
  const cs = store.child(sess.h, child.id), email = "pin:" + child.id;
  const adapter = { name: h.example ? "fixture" : "d1", readLog: () => cs.readLog(), appendLog: (e) => cs.appendLog(e, email), findOp: (op) => cs.findOp(op), demoNow: () => h.demoNow };
  const me = { email: "", role: "child", via: "pin", name: child.name, household: sess.h, childId: child.id };
  let hopts = {}; try { hopts = JSON.parse((await env.KV.get(`hopts:${sess.h}`)) || "{}"); } catch {}
  if (p === "/kid/api/state" && req.method === "GET") {
    const hv = { allowance: hopts.allowance !== false, units: hopts.units === "points" ? "points" : "dollars", kids: d.kidsView(hopts, [child]), closing: null, flags: {}, setupStage: hopts.setupStage || "done",
      household: { id: h.id, name: h.name, children: [{ id: child.id, name: child.name }] }, child: { id: child.id, name: child.name }, demo: false, households: [] };
    if (hopts.setupStage === "people") return json({ setupStage: "people", me, version: d.VERSION, ...hv });
    return json({ ...(await d.buildState(adapter, cs, store, sess.h, url, me)), ...hv });
  }
  const m = /^\/kid\/api\/child\/(mark|undo)$/.exec(p);
  if (m && req.method === "POST") {
    let b = null; try { b = await req.json(); } catch {}
    const today = (adapter.demoNow() || d.nowET()).slice(0, 10);
    const after = async () => { try { await cs.saveWeeks(computeWeeks(foldLog(await cs.readLog()).daily, {}, await d.loadTimeline(cs), child.id)); } catch {} d.notify(env, ectx, sess.h, child.id); };
    const r = await childCheck({ store, hid: sess.h, h, child, cs, adapter, me, email, today, validateMark: d.validateMark, loadTimeline: d.loadTimeline }, b, m[1], env, ectx, after);
    return json(r.body, r.status);
  }
  return json({ error: "Children can only view and check off their own chores." }, 403); // settings, money, notes, backups, reset: never via a child session
}

/** Guardian PIN management (behind Access; writer only). */
export async function kidPinRoutes(req, env, p, { json, readBody, writer, hid, h, me, store, origin }) {
  if (p !== "/api/kidpin" && !p.startsWith("/api/kidpin/")) return null;
  if (!writer) return json({ error: "guardians only" }, 403);
  if (!hid || !h) return json({ error: "Finish setup first" }, 409);
  if (p === "/api/kidpin" && req.method === "GET") {
    const rows = await store.all(`SELECT child_id, updated_at, updated_by, locked_until FROM child_pins WHERE household_id=?`, hid);
    return json({ enabled: kidPinEnabled(env), url: origin + "/kid/", kids: h.children.map((c) => { const r = rows.find((x) => x.child_id === c.id);
      return { id: c.id, name: c.name, hasPin: !!r, updatedAt: r ? r.updated_at : null, locked: !!(r && r.locked_until && Date.parse(r.locked_until) > Date.now()) }; }) });
  }
  const m = /^\/api\/kidpin\/([a-z0-9-]{1,30})(\/signout)?$/.exec(p); const kid = m && h.children.find((c) => c.id === m[1]);
  if (!kid) return json({ error: "unknown child" }, 404);
  const now = new Date().toISOString();
  if (!m[2] && req.method === "PUT") {
    if (!kidPinEnabled(env)) return json({ error: "PIN sign-in isn't configured on the server." }, 503);
    const b = (await readBody(req)) || {}, bad = pinProblem(b.pin); if (bad) return json({ error: bad }, 400);
    const x = await pinHash(env, String(b.pin));
    // New or reset PIN: also bumps session_version, so every device signed in with the old PIN is signed out.
    await store.run(`INSERT INTO child_pins (household_id,child_id,salt,hash,iterations,session_version,fails,lockouts,locked_until,updated_by,updated_at) VALUES (?,?,?,?,?,1,0,0,NULL,?,?)
      ON CONFLICT(household_id,child_id) DO UPDATE SET salt=excluded.salt, hash=excluded.hash, iterations=excluded.iterations, session_version=child_pins.session_version+1, fails=0, lockouts=0, locked_until=NULL, updated_by=excluded.updated_by, updated_at=excluded.updated_at`,
      hid, kid.id, x.salt, x.hash, x.iterations, me.email, now);
    await store.audit(hid, "kidpin", me, { child: kid.id, action: "set" }, kid.id); // never the PIN
    return json({ ok: true, child: kid.id, hasPin: true });
  }
  if (!m[2] && req.method === "DELETE") { await store.run(`DELETE FROM child_pins WHERE household_id=? AND child_id=?`, hid, kid.id); await store.audit(hid, "kidpin", me, { child: kid.id, action: "remove" }, kid.id); return json({ ok: true, hasPin: false }); }
  if (m[2] && req.method === "POST") {
    await store.run(`UPDATE child_pins SET session_version=session_version+1 WHERE household_id=? AND child_id=?`, hid, kid.id);
    await store.audit(hid, "kidpin", me, { child: kid.id, action: "signout-devices" }, kid.id); return json({ ok: true });
  }
  return json({ error: "bad request" }, 400);
}
