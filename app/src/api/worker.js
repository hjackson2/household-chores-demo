import { DEFAULT_SETTINGS, defaultTimeline, settingsFor, activeChores, computeWeeks, foldLog, currentWeekStart, cell, addDays, dow, weekOf,
  validateSettings, diff, talkChores, excuseCovers, dayExcuse, wholeDay } from "../core/rules.js";
import { validateHousehold, accessStatus, LEGACY } from "../core/household.js";
import { SheetsAdapter } from "./adapters.js";
import { verifyAccess, roleFor } from "./auth.js";
import { Store, dumpHousehold, restoreDump } from "./store.js";
import { notify } from "./live.js";
import { ASSETS, VERSION } from "../assets.gen.js";
import * as Pair from "./pairing.js";
import { alertRoutes, runAlerts } from "./alerts.js";
import { dueOf, fmt12 } from "../core/alerts.js";
import { kidRoutes, kidPinRoutes, childCheck, pendingFor, reviewAction } from "./kid.js";
import { extraRoutes, sweepClosed, kidsView, SNAPSHOT_TTL, safeLog } from "./extras.js";
export { PairingDO } from "./pairing.js";
export { HouseholdLive } from "./live.js";

const DAYN = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const SEC = { "x-content-type-options": "nosniff", "referrer-policy": "same-origin", "x-frame-options": "DENY", "permissions-policy": "camera=(), microphone=(), geolocation=()" };
export const CSP = "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self' wss:; font-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'";
const json = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { ...SEC, "content-type": "application/json", "cache-control": "no-store" } });
const WRITER_ONLY_ASSETS = new Set(["/settings.js", "/setup.js", "/alerts.js"]);
export function nowET() {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date()).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}
export async function identify(req, env) {
  if (typeof env.__identity === "function") return env.__identity(req); // test harness only (cannot be set via bindings)
  return verifyAccess(req, env);
}
export async function loadTimeline(cs) { const t = cs ? await cs.timeline() : []; return t.length ? t : defaultTimeline(); }

/** Plain-English lines for settings that start in a given week. */
export function describeChanges(audit, weekStart) {
  const L = { weekly: "Weekly allowance", perMiss: "Money off per miss", deductionCap: "Most money off in a week", minPayout: "Lowest weekly payout",
    "bonus.amount": "Perfect-week bonus", "bonus.enabled": "Perfect-week bonus on", "screen.cutThreshold": "Misses before screen time drops",
    payoutDow: "Payday", chores: "Chore list", exceptions: "Skip days",
    practiceWeeks: "Practice weeks", "talkFlag.enabled": "'Talk with your child' flag" };
  const fmt = (p, v) => p.endsWith("Dow") ? DAYN[v] : typeof v === "number" && /weekly|perMiss|deduction|minPayout|bonus.amount/.test(p) ? "$" + v : Array.isArray(v) ? (v.length + " item" + (v.length === 1 ? "" : "s")) : String(v);
  const out = [];
  for (const a of audit.filter((a) => a.effectiveFrom === weekStart))
    for (const c of a.changes) if (L[c.path] || c.path.startsWith("chores")) out.push(c.path.startsWith("chores") ? "The chore list changed" : `${L[c.path]}: ${fmt(c.path, c.old)} → ${fmt(c.path, c.new)}`);
  return [...new Set(out)];
}

const cookie = (req, k) => { const m = new RegExp("(?:^|;\\s*)" + k + "=([^;]*)").exec(req.headers.get("cookie") || ""); return m ? decodeURIComponent(m[1]) : ""; };
/**
 * Per-request context. Effective role = deploy-time gate (Access + WRITERS/READERS) AND household membership in D1.
 * Demo households are private to one guardian (kind='demo').
 */
export async function ctxFor(req, env, url, envRole, email) {
  const store = new Store(env.DB);
  const demo = false; // Release 1: demo mode retired (no demo households are read)
  let hid = null, member = null, households = [];
  let childLogin = null;
  if (demo) { const d = await store.demoHousehold(email); hid = d && d.id; member = "owner"; }
  else if (envRole === "child") { // child sign-in: exactly one household + one child, from child_logins; never guardian rights
    childLogin = await store.childLoginFor(email);
    if (childLogin) { hid = childLogin.hid; member = "child"; households = [{ id: childLogin.hid, name: childLogin.name, role: "child" }]; }
  } else {
    households = await store.householdsFor(email);
    const want = url.searchParams.get("hh") || cookie(req, "hh");
    const h = households.find((x) => x.id === want) || households[0];
    if (h) { hid = h.id; member = h.role; }
  }
  const household = hid ? await store.loadHousehold(hid) : null;
  const writer = envRole === "writer" && (!household || member === "owner" || member === "guardian");
  const kids = household ? household.children : [];
  const want = url.searchParams.get("child") || cookie(req, "child");
  const child = childLogin ? kids.find((c) => c.id === childLogin.cid) || null : kids.find((c) => c.id === want) || kids[0] || null;
  const csFor = (c) => store.child(hid, c.id);
  const adapterFor = (c) => {
    if (env.DATA_SOURCE === "sheets" && hid === LEGACY.id && c.id === LEGACY.child.id) return new SheetsAdapter(env); // cutover path (off)
    const cs = csFor(c);
    return { name: household.example ? "fixture" : "d1", readLog: () => cs.readLog(), appendLog: (e) => cs.appendLog(e, email), findOp: (op) => cs.findOp(op), demoNow: () => household.demoNow };
  };
  return { store, demo, hid, household, households, member, writer, childLogin, configured: !!(household && household.configured), child,
    cs: child && csFor(child), adapter: child && adapterFor(child), csFor, adapterFor };
}
/** Save one settings version (next-week rule; retro needs confirm). Shared by Settings and the setup interview. */
export async function saveVersion(ctx, cs, s, from, cur, me, confirmRetro) {
  const timeline = await loadTimeline(cs);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || dow(from) !== 0) return { status: 400, body: { error: "Changes must start on a Sunday" } };
  if (from <= cur && confirmRetro !== true) return { status: 409, body: { error: "retroactive", message: `This changes week ${from}, which has already started. Confirm to apply it retroactively.` } };
  const before = settingsFor(timeline, from), changes = diff(before, s);
  if (!changes.length) return { status: 200, body: { ok: true, unchanged: true } };
  const t = timeline.filter((v) => v.effectiveFrom !== from).concat([{ effectiveFrom: from, settings: s }]).sort((x, y) => x.effectiveFrom.localeCompare(y.effectiveFrom));
  await cs.saveTimeline(t);
  await ctx.store.audit(ctx.hid, "settings", me, { effectiveFrom: from, retroactive: from <= cur, changes }, cs.cid);
  return { status: 200, body: { ok: true, effectiveFrom: from, changes } };
}
const weeksNow = (h) => { const now = (h && h.demoNow) || nowET(), cur = weekOf(now.slice(0, 10)); return { cur, next: addDays(cur, 7) }; };
const roleOf = (env) => (e) => roleFor(e, env);
const houseView = (h, env) => h && { id: h.id, name: h.name, guardians: h.guardians.map((g) => ({ id: g.id, name: g.name, email: g.email, role: g.role, owner: g.owner, access: accessStatus(g, roleOf(env)) })),
  children: h.children, archived: h.archived };

export async function buildState(adapter, cs, store, hid, url, me) {
  const [log, timeline, audit] = await Promise.all([adapter.readLog(), loadTimeline(cs), store.auditList(hid, "settings", cs.cid)]);
  const { daily, laundry, reviews } = foldLog(log);
  const weeks = computeWeeks(daily, laundry, timeline, cs.cid);
  const now = adapter.demoNow() || nowET(), today = now.slice(0, 10);
  const s0 = settingsFor(timeline, weekOf(today));
  let ws = url.searchParams.get("week");
  if (!ws || !weeks.some((w) => w.start === ws)) ws = currentWeekStart(today, s0);
  const week = weeks.find((w) => w.start === ws), s = settingsFor(timeline, ws), chores = activeChores(s);
  const days = [...Array(7)].map((_, i) => { const date = addDays(ws, i); return { date, dow: dow(date), cells: chores.map((c) => cell(daily, date, c, s, cs.cid)), due: chores.map((c) => dueOf(c, s, date)),
    exception: (s.exceptions.find((e) => excuseCovers(e, date, cs.cid)) || {}).reason || "" }; });
  const de = dayExcuse(s0, today, cs.cid), exView = (e) => ({ date: e.date, to: e.to || e.date, reason: e.reason || "", all: !e.childId });
  const inWeek = log.filter((e) => e.date >= ws && e.date <= week.end).reverse();
  const nm = (e) => ({ ...e, byName: String(e.by).replace(/\s*\(example\)$/, "") });
  const misses = inWeek.filter((e) => e.status === "Fail").map(nm);
  return { me, version: VERSION, source: adapter.name, example: adapter.name === "fixture", now, today, weekStart: ws, week, weeks, days,
    chores: chores.map((c) => ({ name: c.name, chore: c.chore, slot: c.slot, group: c.group, time: c.time, days: c.days, howTo: c.howTo || "", deadline: c.deadline || "", note: c.note || "", checklist: c.checklist || [], roomChore: !!c.roomChore })),
    rules: { weekly: s.weekly, perMiss: s.perMiss, deductionCap: s.deductionCap, minPayout: s.minPayout, bonus: s.bonus, screen: s.screen,
      payoutDay: DAYN[s.payoutDow], talkChore: s.talkFlag.enabled ? talkChores(s.talkFlag).join(", ") : "", talkChores: s.talkFlag.enabled ? talkChores(s.talkFlag) : [], savingsPct: s.savingsPct, groups: s.groups || [] },
    kiosk: s0.kiosk, season: { start: s0.season.start, end: addDays(s0.season.lastWeek, 6) },
    comments: inWeek.filter((e) => e.comment).slice(0, 5).map(nm), history: inWeek.slice(0, 60).map(nm), misses,
    excusedToday: de ? exView(de) : null, // 'Excused today' banner (guardian board, /kid, /k)
    ...(me.role === "writer" ? { excuses: (s0.exceptions || []).filter((e) => wholeDay(e) && (e.to || e.date) >= addDays(today, -30)).map(exView) } : {}),
    newThisWeek: describeChanges(audit, ws), syncedAt: new Date().toISOString(),
    reviews: reviews.filter((r) => r.state === "pending" || (r.date >= ws && r.date <= week.end)).map(nm) }; // child check-offs waiting for review + sent-back notes
}
/** Refresh the weeks cache for one child and ping live screens. */
async function afterWrite(ctx, env, ectx, c) {
  try { const cs = ctx.csFor(c), ad = ctx.adapterFor(c); const { daily, laundry } = foldLog(await ad.readLog()); await cs.saveWeeks(computeWeeks(daily, laundry, await loadTimeline(cs), c && c.id)); } catch {}
  notify(env, ectx, ctx.hid, c && c.id);
}

async function readBody(req) { try { return await req.json(); } catch { return null; } }
const asset = (p) => { const a = ASSETS[p === "/" || p === "/settings" || p === "/setup" || p === "/help" || p === "/me" ? "/index.html" : p]; return a && new Response(a.b64 ? Uint8Array.from(atob(a.body), (c) => c.charCodeAt(0)) : a.body,
  { headers: { ...SEC, ...(a.type.startsWith("text/html") ? { "content-security-policy": CSP } : {}), "content-type": a.type, "cache-control": ["/sw.js", "/", "/settings", "/setup", "/help", "/me"].includes(p) ? "no-cache" : "public, max-age=300" } }); };

export const PUBLIC_INSTALL_ASSETS = new Set(["/manifest.webmanifest", "/icon-192.png", "/icon-512.png", "/icon-192-maskable.png", "/icon-512-maskable.png", "/apple-touch-icon.png", "/sw.js"]);
export default {
  async scheduled(evt, env, ectx) {
    if (env.TRACKING_PAUSED === "1") { safeLog("tracking-paused", { kind: evt.cron }); return; } //: no alerts/sweep while paused; delete the var to resume
    if (evt.cron === "*/5 * * * *") { ectx.waitUntil(runAlerts(env, new Store(env.DB), nowET).then((r) => safeLog("alerts-run", { kind: `${r.jobs}/${r.sent}/${r.failed}/${r.blocked}/${r.ms}ms` })).catch((e) => safeLog("alerts-error", { kind: String(e && e.message || e).slice(0, 80) }))); return; }
    ectx.waitUntil(sweepClosed(env, wipeHousehold, new Store(env.DB)));
  },
  async fetch(req, env, ectx) {
    const url = new URL(req.url), p = url.pathname;
    if (p === "/k" || p.startsWith("/k/")) return kioskRoutes(req, env, url, p); // device-key only; never Access identity
    // WebAPK prep: install metadata only (no data, no app code). Served without identity so Google's WebAPK minting server can fetch it
    // If the owner approves an Access bypass app for exactly these paths (not included in this demo). Until then Access still 302s them.
    if (req.method === "GET" && PUBLIC_INSTALL_ASSETS.has(p)) { const r = asset(p); if (r) return r; }
    // Child PIN sign-in: the ONLY routes served without Cloudflare Access (Access bypass for /kid and /kid/*). Uses the kid session cookie only, never Access identity.
    if (p === "/kid" || p.startsWith("/kid/")) return kidRoutes(req, env, ectx, url, p, { json, SEC, CSP, ASSETS, VERSION, Store, nowET, buildState, validateMark, loadTimeline, kidsView, notify });
    const email = await identify(req, env), envRole = roleFor(email, env);
    if (!envRole) return new Response("Not authorized. This preview is protected by Cloudflare Access.", { status: email ? 403 : 401, headers: SEC });
    if (url.searchParams.has("demo") && req.method === "GET" && !p.startsWith("/api/")) // Release 1: demo mode retired; old links land on the app
      return new Response(null, { status: 302, headers: { ...SEC, location: "/", "cache-control": "no-store", "set-cookie": "demo=; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=0" } });
    const ctx = await ctxFor(req, env, url, envRole, email);
    const writer = ctx.writer, h = ctx.household, store = ctx.store, hid = ctx.hid;
    const g = h && h.guardians.find((x) => x.email === email);
    const isChild = !writer && envRole === "child" && !!ctx.childLogin && !!ctx.child;
    const me = { email, role: writer ? "writer" : isChild ? "child" : "reader", name: isChild ? ctx.child.name : (g && g.name) || email.split("@")[0], household: hid, ...(isChild ? { childId: ctx.child.id } : {}) };
    if ((p === "/settings" || p === "/setup" || WRITER_ONLY_ASSETS.has(p)) && !writer) return new Response("Guardians only.", { status: 403, headers: SEC });
    if ((p === "/me" || p === "/me.js") && !isChild) return p === "/me" && writer ? Response.redirect(new URL("/settings", req.url).toString(), 302) : new Response("Children only.", { status: 403, headers: SEC }); // child 'My settings'

    if (req.method === "GET") { const r = asset(p); if (r) return r; }
    if (p === "/api/version") return json({ version: VERSION });
    if (p === "/api/live") { // per-household live sync (WebSocket); members only
      if (!hid || !env.LIVE) return json({ error: "live sync unavailable" }, 404);
      return env.LIVE.get(env.LIVE.idFromName(hid)).fetch(req);
    }
    const HO = hid && env.KV ? `hopts:${hid}` : null;
    let hopts = {}; try { hopts = HO ? JSON.parse((await env.KV.get(HO)) || "{}") : {}; } catch { hopts = {}; }
    const saveOpts = async (b) => { if (HO && (typeof b.allowance === "boolean" || ["points", "dollars"].includes(b.units))) {
      hopts = { ...hopts, ...(typeof b.allowance === "boolean" ? { allowance: b.allowance } : {}), ...(["points", "dollars"].includes(b.units) ? { units: b.units } : {}) }; await env.KV.put(HO, JSON.stringify(hopts)); } };
    const putOpts = async (o) => { if (!HO) return; hopts = { ...hopts, ...o }; await env.KV.put(HO, JSON.stringify(hopts)); };
    { const ar = await alertRoutes(req, env, p, { json, readBody, writer, hid, h, me, store, childId: isChild ? ctx.child.id : null }); if (ar) return ar; }
    { const kr = await kidPinRoutes(req, env, p, { json, readBody, writer, hid, h, me, store, origin: url.origin }); if (kr) return kr; }
    { const xr = await extraRoutes(req, env, p, { json, readBody, writer, hid, h, hopts, me, putOpts, wipeHousehold, store }); if (xr) return xr; }
    const hv = () => ({ allowance: hopts.allowance !== false, units: hopts.units === "points" ? "points" : "dollars", kids: h ? kidsView(hopts, h.children) : [], closing: hopts.closing || null,
      flags: { pairing: Pair.enabled(env), invites: env.INVITES === "1", notificationsSending: false }, setupStage: h ? (hopts.setupStage || "done") : null, household: writer ? houseView(h, env) : h && { id: h.id, name: h.name, children: h.children }, child: ctx.child && { id: ctx.child.id, name: ctx.child.name }, demo: ctx.demo,
      households: ctx.households.map((x) => ({ id: x.id, name: x.name })) });
    if (p === "/api/state" && req.method === "GET") {
      if (!ctx.configured || !ctx.child) return json({ setupNeeded: true, me, version: VERSION, ...hv() });
      if (hopts.setupStage === "people") return json({ setupStage: "people", me, version: VERSION, ...hv() }); // stage 1 saved; chores/allowance still to do
      return json({ ...(await buildState(ctx.adapter, ctx.cs, store, hid, url, me)), ...hv(), ...(writer ? { reviewCount: (await pendingFor(store, hid, h)).length } : {}) });
    }
    if (p === "/api/household") {
      if (!writer) return json({ error: "guardians only" }, 403);
      if (req.method === "GET") return json({ ...hv(), configured: ctx.configured, accessNote: "Saving guardians here only stores them. Sign-in access comes from Cloudflare Access and the app's access lists, which only the account owner can change." });
      if (req.method === "PUT") {
        if (!h) return json({ error: "setup needed" }, 409);
        const b = await readBody(req); if (!b) return json({ error: "bad json" }, 400);
        let r; try { r = validateHousehold(b, h); } catch (e) { return json({ error: e.message }, 400); }
        if (!r.household.guardians.some((x) => x.email === email && x.role === "parent")) return json({ error: "Keep yourself on the list as a Guardian who can edit, so you can still open this household." }, 400); // never orphan the household
        const backup = await preSaveBackup(ctx, env, me, "household");
        await saveOpts(b); await store.saveHousehold(hid, r.household, me); await store.audit(hid, "household", me, { via: "settings", name: r.household.name, guardians: r.household.guardians.length, children: r.household.children.map((c) => c.name) });
        notify(env, ectx, hid);
        return json({ ok: true, backup, allowance: hopts.allowance !== false, household: houseView(await store.loadHousehold(hid), env), archived: r.removed.map((c) => c.name) });
      }
    }
    if (p === "/api/setup") {
      if (!writer) return json({ error: "guardians only" }, 403);
      const { cur, next } = weeksNow(h);
      if (req.method === "GET") {
        const kids = await Promise.all((h ? h.children : []).map(async (c) => ({ id: c.id, name: c.name, settings: settingsFor(await loadTimeline(ctx.csFor(c)), next) })));
        return json({ ...hv(), me: { email, name: me.name }, configured: ctx.configured, children: kids, defaults: DEFAULT_SETTINGS, currentWeek: cur, nextWeek: next });
      }
      if (req.method === "POST") {
        const b = await readBody(req); if (!b) return json({ error: "bad json" }, 400);
        let r; try { r = validateHousehold(b, h || { children: [], archived: [] }); } catch (e) { return json({ error: e.message }, 400); }
        if (!r.household.guardians.some((x) => x.email === email && x.role === "parent")) return json({ error: "Include yourself as a Guardian who can edit." }, 400);
        if (b.stage === "people") { // Stage 1: save the household + people for real; chores/allowance come later (any parent)
          let id = hid; const first = !id;
          if (!id) id = await store.createHousehold({ name: r.household.name, kind: "live", demoNow: null });
          await store.saveHousehold(id, r.household, me);
          if (env.KV && (first || hopts.setupStage === "people")) await env.KV.put(`hopts:${id}`, JSON.stringify({ ...(first ? {} : hopts), setupStage: "people" })); // a finished household stays finished
          await store.audit(id, "household", me, { via: "setup-people", name: r.household.name, guardians: r.household.guardians.length, children: r.household.children.map((c) => c.name) });
          notify(env, ectx, id);
          return json({ ok: true, stage: "people", household: houseView(await store.loadHousehold(id), env), archived: r.removed.map((c) => c.name) });
        }
        const sets = []; try { (b.children || []).forEach((c) => sets.push(validateSettings(c.settings || DEFAULT_SETTINGS /* empty: no chores -> "need at least one chore", never a preset */))); } catch (e) { return json({ error: "Child settings: " + e.message }, 400); }
        const wipe = b.confirmErase === "DELETE";
        await preSaveBackup(ctx, env, me, "setup");
        if (b.confirmErase && !wipe) return json({ error: "To erase removed children's data, type DELETE exactly. Leave it blank to keep their data." }, 400);
        let id = hid;
        if (id && typeof b.allowance === "boolean") await saveOpts(b);
        if (!id) id = await store.createHousehold({ name: r.household.name, kind: ctx.demo ? "demo" : "live", demoOwner: ctx.demo ? email : null, demoNow: null }); // Release 1: real clock
        await store.saveHousehold(id, r.household, me);
        if (env.KV) { let o = {}; try { o = JSON.parse((await env.KV.get(`hopts:${id}`)) || "{}"); } catch {} if (typeof b.allowance === "boolean") o.allowance = b.allowance; o.setupStage = "done"; await env.KV.put(`hopts:${id}`, JSON.stringify(o)); }
        const c2 = { ...ctx, hid: id }, results = [];
        for (let i = 0; i < r.household.children.length; i++) {
          const c = r.household.children[i], cs = store.child(id, c.id);
          if (!(await cs.hasSettings())) {
            await cs.saveTimeline([{ effectiveFrom: next, settings: sets[i] }]);
            await store.audit(id, "settings", me, { effectiveFrom: next, retroactive: false, changes: [{ path: "setup", old: null, new: "created by setup interview" }] }, c.id);
            results.push({ child: c.name, effectiveFrom: next, created: true }); continue; }
          const sv = await saveVersion(c2, cs, sets[i], next, cur, me, false); results.push({ child: c.name, ...sv.body });
        }
        const erased = [];
        if (wipe) { const ids = new Set(Array.isArray(b.eraseIds) ? b.eraseIds.map(String) : []); // also children set aside by an earlier 'People' save in this interview
          for (const c of [...r.removed, ...(h ? h.archived : []).filter((a) => ids.has(a.id) && !r.removed.some((x) => x.id === a.id))]) { await store.deleteChild(id, c.id); erased.push(c.name); } }
        await store.audit(id, "household", me, { via: "setup", name: r.household.name, guardians: r.household.guardians.length, children: r.household.children.map((c) => c.name) });
        notify(env, ectx, id);
        return json({ ok: true, effectiveFrom: next, results, archived: r.removed.filter(() => !wipe).map((c) => c.name), erased, household: houseView(await store.loadHousehold(id), env) });
      }
    }
    if (p === "/api/backup" && req.method === "GET") {
      if (!writer) return json({ error: "guardians only" }, 403);
      const b = await snapshotSpace(ctx);
      return new Response(JSON.stringify(b, null, 1), { headers: { ...SEC, "content-type": "application/json", "cache-control": "no-store",
        "content-disposition": `attachment; filename="chores-backup-${b.takenAt.slice(0, 10)}${ctx.demo ? "-demo" : ""}.json"` } });
    }
    if (p === "/api/reset" && req.method === "POST") { // 'Start setup over'
      if (!writer) return json({ error: "guardians only" }, 403);
      const b = await readBody(req); if (!b || !["archive", "delete"].includes(b.mode)) return json({ error: "mode must be archive or delete" }, 400);
      if (b.mode === "delete" && b.confirm !== "RESET") return json({ error: "Type RESET exactly to delete history." }, 400);
      if (!ctx.configured) return json({ error: "Nothing to reset yet" }, 409);
      let archiveId = null;
      if (b.mode === "archive") {
        const snap = await snapshotSpace(ctx); archiveId = snap.takenAt.replace(/[^0-9]/g, "").slice(0, 14) + "-" + crypto.randomUUID().slice(0, 4);
        await store.putArchive(hid, { id: archiveId, by: me.name, ...snap });
      }
      await store.clearHousehold(hid, email);
      await store.audit(hid, "reset", me, { mode: b.mode, archiveId, household: h.name, children: h.children.map((c) => c.name) }); // survives every reset
      notify(env, ectx, hid);
      return json({ ok: true, mode: b.mode, archiveId });
    }
    if (p === "/api/archives" && req.method === "GET") {
      if (!writer) return json({ error: "guardians only" }, 403);
      return json({ archives: hid ? await store.archives(hid) : [], resets: hid ? (await store.auditList(hid, "reset")).reverse() : [] });
    }
    const am = /^\/api\/archives\/([0-9a-f-]{8,40})$/.exec(p);
    if (am && req.method === "GET") {
      if (!writer) return json({ error: "guardians only" }, 403);
      const a = hid && (await store.archive(hid, am[1])); return a ? json(a) : json({ error: "not found" }, 404);
    }
    if (p === "/api/reset-all" || p.startsWith("/api/reset-all/")) {
      if (envRole !== "writer" || !writer) return json({ error: "guardians only" }, 403); // WRITERS only
      const r = await resetRoutes(req, env, ectx, ctx, me, p); if (r) return r;
    }
    if (!ctx.configured || !ctx.child) return json({ error: "setup needed" }, 409);
    const adapter = ctx.adapter, cs = ctx.cs;

    if ((p === "/api/child/mark" || p === "/api/child/undo") && req.method === "POST") { // child sign-in (Google via Access): mark done -> pending review
      if (!isChild) return json({ error: "Only a child sign-in uses this. Guardians check off chores directly." }, 403);
      const b = await readBody(req), today = (adapter.demoNow() || nowET()).slice(0, 10);
      const r = await childCheck({ store, hid, h, child: ctx.child, cs, adapter, me, email, today, validateMark, loadTimeline }, b, p.endsWith("undo") ? "undo" : "mark", env, ectx, () => afterWrite(ctx, env, ectx, ctx.child));
      return json(r.body, r.status);
    }
    if (p === "/api/review") { // guardian review of child check-offs
      if (!writer) return json({ error: "guardians only" }, 403);
      if (req.method === "GET") return json({ pending: await pendingFor(store, hid, h) });
      if (req.method === "POST") { const b = await readBody(req); const r = await reviewAction({ store, hid, h, me }, b);
        if (r.status === 200) await afterWrite(ctx, env, ectx, r.body.child); return json(r.body, r.status); }
    }
    if (p === "/api/mark" && req.method === "POST") {
      if (!writer) return json({ error: "read-only" }, 403); // child sign-ins are read-only
      const b = await readBody(req); if (!b) return json({ error: "bad json" }, 400);
      const today = (adapter.demoNow() || nowET()).slice(0, 10);
      if (typeof b.date === "string" && b.date > today) return json({ error: "ahead", message: "You can't check off a chore ahead of time. Future days are a preview." }, 400);

      const r = await validateMark(b, cs, adapter); if (r.error) return json(r, r.status || 400);
      if (b.clientId && adapter.findOp) { const dup = await adapter.findOp(String(b.clientId).slice(0, 64)); if (dup) return json({ ok: true, entry: dup, duplicate: true }); }
      const e = { date: b.date, group: b.group, status: b.status, by: me.name, comment: String(b.comment || "").slice(0, 500), ts: new Date().toISOString(),
        ...(b.clientId ? { clientId: String(b.clientId).slice(0, 64) } : {}), ...(b.queuedAt ? { queuedAt: String(b.queuedAt).slice(0, 30) } : {}) };
      await adapter.appendLog(e); await afterWrite(ctx, env, ectx, ctx.child);
      return json({ ok: true, entry: e });
    }
    if (p === "/api/excuse" || p === "/api/excuse/remove") { // whole-day / range excuse (guardians only; kids can't create or request one)
      if (!writer) return json({ error: "guardians only" }, 403);
      if (req.method !== "POST") return json({ error: "POST only" }, 405);
      const b = await readBody(req); if (!b) return json({ error: "bad json" }, 400);
      const r = await excuseAction(ctx, env, ectx, me, b, p.endsWith("remove") ? "remove" : "add", (adapter.demoNow() || nowET()).slice(0, 10));
      return json(r.body, r.status);
    }
    if (p === "/api/pair" || p === "/api/devices" || p.startsWith("/api/devices/")) {
      if (!Pair.enabled(env)) return new Response("Not found", { status: 404, headers: SEC });
      if (!writer) return json({ error: "guardians only" }, 403);
      if (p === "/api/pair" && req.method === "POST") {
        const b = (await readBody(req)) || {}; const r = await Pair.createPairing(env, me.name, b.label, hid);
        return json({ ok: true, link: `${url.origin}/k/pair/${r.nonce}`, label: r.label, expires: r.expires });
      }
      if (p === "/api/devices" && req.method === "GET") return json({ devices: await Pair.listDevices(env, hid) });
      const dm = /^\/api\/devices\/([0-9a-f-]{36})$/.exec(p);
      if (dm && req.method === "DELETE") return json({ ok: await Pair.revokeDevice(env, dm[1]) });
      return json({ error: "bad request" }, 400);
    }
    if (p === "/api/settings/backups" || p.startsWith("/api/settings/backups/")) { // guardians only: automatic pre-save backups
      if (!writer) return json({ error: "guardians only" }, 403);
      if (!env.KV || !hid) return json({ backups: [] });
      const pre = `savebak:${hid}:`;
      if (p === "/api/settings/backups") { const l = await env.KV.list({ prefix: pre }); return json({ backups: (l.keys || []).map((k) => ({ id: k.name.slice(pre.length), via: k.metadata?.via || "", by: k.metadata?.by || "" })).reverse().slice(0, 50) }); }
      const id = decodeURIComponent(p.slice("/api/settings/backups/".length)); if (!/^[0-9T:.Z-]{20,30}$/.test(id)) return json({ error: "bad id" }, 400);
      const v = await env.KV.get(pre + id); if (!v) return json({ error: "not found" }, 404);
      return new Response(v, { headers: { ...SEC, "content-type": "application/json", "cache-control": "no-store", "content-disposition": `attachment; filename="chores-autobackup-${id.replace(/[:.]/g, "-")}.json"` } });
    }
    if (p === "/api/settings") {
      if (!writer) return json({ error: "guardians only" }, 403);
      const timeline = await loadTimeline(cs), audit = await store.auditList(hid, "settings", cs.cid);
      const { cur, next } = weeksNow(h);
      if (req.method === "GET") return json({ current: settingsFor(timeline, cur), upcoming: settingsFor(timeline, next), timeline, audit: audit.slice(-50).reverse(), currentWeek: cur, nextWeek: next, defaults: DEFAULT_SETTINGS });
      if (req.method === "PUT") {
        const b = await readBody(req); if (!b) return json({ error: "bad json" }, 400);
        let s; try { s = validateSettings(b.settings || {}); } catch (e) { return json({ error: String(e.message) }, 400); }
        const backup = await preSaveBackup(ctx, env, me, "settings");
        const sv = await saveVersion(ctx, cs, s, b.effectiveFrom || next, cur, me, b.confirmRetro);
        if (sv.body && typeof sv.body === "object") sv.body.backup = backup;
        if (sv.body.ok && !sv.body.unchanged) await afterWrite(ctx, env, ectx, ctx.child);
        return json(sv.body, sv.status);
      }
    }
    return new Response("Not found", { status: 404, headers: SEC });
  },
};

/** Excuse a whole day or a date range. Stored as a settings exception {date, to?, childId?, reason, chores: []}
 * in every version of each target child's timeline (applies at once, not next week). childId "all" = every child (stored without childId). */
export const EXCUSE_AHEAD_DAYS = 60;
export async function excuseAction(ctx, env, ectx, me, b, action, today) {
  const h = ctx.household, D = /^\d{4}-\d{2}-\d{2}$/, all = !b.childId || b.childId === "all";
  const kids = all ? h.children : h.children.filter((c) => c.id === b.childId);
  if (!kids.length) return { status: 400, body: { error: "Pick a child or All kids" } };
  const from = String(b.date || ""), to = String(b.to || b.date || "");
  if (!D.test(from) || !D.test(to)) return { status: 400, body: { error: "Pick a date" } };
  if (to < from) return { status: 400, body: { error: "The end date must be on or after the start date" } };
  const same = (e) => wholeDay(e) && e.date === from && (e.to || e.date) === to && (all ? !e.childId : e.childId === b.childId);
  if (action === "add") {
    if (to > addDays(today, EXCUSE_AHEAD_DAYS)) return { status: 400, body: { error: `You can excuse up to ${EXCUSE_AHEAD_DAYS} days ahead` } };
    const reason = String(b.reason ?? "").trim(); if (reason.length > 120) return { status: 400, body: { error: `Reason is too long (${reason.length} characters, max 120)` } };
    if (from < today && b.confirmPast !== true) return { status: 409, body: { error: "past", message: `This excuses ${from}, which has already passed. Confirm to apply it retroactively.` } };
    const ex = { date: from, ...(to !== from ? { to } : {}), ...(all ? {} : { childId: b.childId }), reason: reason || "Excused", chores: [] };
    const backup = await preSaveBackup(ctx, env, me, "excuse"), done = [];
    for (const c of kids) { const cs = ctx.csFor(c), t = await loadTimeline(cs);
      if (settingsFor(t, weekOf(from)).exceptions?.some(same)) continue;
      const before = settingsFor(t, weekOf(today)).exceptions || [];
      await cs.saveTimeline(t.map((v) => ({ ...v, settings: { ...v.settings, exceptions: [...(v.settings.exceptions || []).filter((e) => !same(e)), ex] } })));
      await ctx.store.audit(ctx.hid, "settings", me, { effectiveFrom: weekOf(from), retroactive: from < today, via: "excuse", excuse: ex, changes: [{ path: "exceptions", old: before, new: [...before.filter((e) => !same(e)), ex] }] }, c.id);
      await afterWrite(ctx, env, ectx, c); done.push(c.name); }
    return { status: 200, body: { ok: true, excuse: ex, children: done, backup } };
  }
  const backup = await preSaveBackup(ctx, env, me, "excuse-undo"), done = [];
  for (const c of kids) { const cs = ctx.csFor(c), t = await loadTimeline(cs);
    if (!t.some((v) => (v.settings.exceptions || []).some(same))) continue;
    const before = settingsFor(t, weekOf(today)).exceptions || [], gone = t.flatMap((v) => (v.settings.exceptions || []).filter(same))[0];
    await cs.saveTimeline(t.map((v) => ({ ...v, settings: { ...v.settings, exceptions: (v.settings.exceptions || []).filter((e) => !same(e)) } })));
    await ctx.store.audit(ctx.hid, "settings", me, { effectiveFrom: weekOf(from), retroactive: from < today, via: "excuse-undo", excuse: gone, changes: [{ path: "exceptions", old: before, new: before.filter((e) => !same(e)) }] }, c.id);
    await afterWrite(ctx, env, ectx, c); done.push(c.name); }
  if (!done.length) return { status: 404, body: { error: "No excuse like that to remove" } };
  return { status: 200, body: { ok: true, removed: { date: from, to, all }, children: done, backup } };
}
/** Settings Release: snapshot the whole household into KV before every guardian save (settings, household, setup). 90-day TTL, free tier. */
export const SAVEBAK_TTL = 90 * 864e2;
export async function preSaveBackup(ctx, env, me, via) {
  if (!env.KV || !ctx.hid || !ctx.household) return null;
  try { const snap = await snapshotSpace(ctx), key = `savebak:${ctx.hid}:${new Date().toISOString()}`;
    await env.KV.put(key, JSON.stringify({ via, by: me.email || me.name || "", ...snap }), { expirationTtl: SAVEBAK_TTL, metadata: { via, by: me.name || "" } }); return key;
  } catch (e) { return null; } // a failed backup never blocks the save, but it is reported back
}
/** Everything in this household: guardians, each child's settings, audit, check-offs and computed weeks/payouts. */
export async function snapshotSpace(ctx) {
  const me = { role: "writer", name: "backup", email: "" }, url = new URL("https://x/"), h = ctx.household, children = [];
  for (const c of h ? h.children : []) {
    const cs = ctx.csFor(c), ad = ctx.adapterFor(c), st = await buildState(ad, cs, ctx.store, ctx.hid, url, me);
    children.push({ id: c.id, name: c.name, settingsTimeline: await loadTimeline(cs), settingsAudit: await ctx.store.auditList(ctx.hid, "settings", c.id),
      checkoffs: await ad.readLog(), weeks: st.weeks.map((w) => ({ start: w.start, misses: w.misses, deduction: w.deduction, bonus: w.bonus, payout: w.payout, screenNext: w.screenNext, practice: w.practice })) });
  }
  return { kind: "chores-backup", format: 2, version: VERSION, takenAt: new Date().toISOString(), demo: ctx.demo, household: h && { id: h.id, name: h.name, guardians: h.guardians, children: h.children },
    householdAudit: ctx.hid ? await ctx.store.auditList(ctx.hid, "household") : [], resetAudit: ctx.hid ? await ctx.store.auditList(ctx.hid, "reset") : [], children };
}

export async function validateMark(b, cs, adapter) {
  const special = b.group === "Note"; // old weekly "Laundry" check is gone: falls through to "unknown chore"
  if (!/^\d{4}-\d{2}-\d{2}$/.test(b.date || "")) return { error: "invalid date" };
  const s = settingsFor(await loadTimeline(cs), weekOf(b.date));
  if (b.date < s.season.start || b.date > addDays(s.season.lastWeek, 6)) return { error: "out of season" };
  const okStatus = b.group === "Note" ? b.status === "" : ["Pass", "Fail", "Excused"].includes(b.status);
  if (!okStatus) return { error: "invalid status" };
  if (!special) {
    const c = activeChores(s).find((x) => x.name === b.group); if (!c) return { error: "unknown chore" };
    if (!c.days.includes(dow(b.date))) return { error: "That chore doesn't count on this day" };
  }
  if (s.lockAfterDays > 0) {
    const now = (adapter.demoNow() || nowET()).slice(0, 10), lockDate = addDays(addDays(weekOf(b.date), 6), s.lockAfterDays);
    if (now > lockDate && b.unlock !== true) return { error: "locked", status: 423, message: "This week is locked. Confirm to change it anyway." };
  }
  return {};
}

const KIOSK_ASSETS = { "/k/app.js": "/app.js", "/k/app.css": "/app.css", "/k/queue.js": "/queue.js", "/k/icon-192.png": "/icon-192.png", "/k/help.js": "/help.js", "/k/chores.js": "/chores.js" };
const page = (msg, status) => new Response(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Kitchen screen</title><body style="font:20px system-ui;padding:40px">${msg}</body>`,
  { status, headers: { ...SEC, "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } });
// Public install files for the kiosk app: static, no data, no key needed (browsers fetch manifest/icons without cookies).
const KIOSK_PUBLIC = { "/k/icon-192.png": "/icon-192.png", "/k/icon-512.png": "/icon-512.png", "/k/icon-192-maskable.png": "/icon-192-maskable.png", "/k/icon-512-maskable.png": "/icon-512-maskable.png", "/k/apple-touch-icon.png": "/apple-touch-icon.png" };
export const KIOSK_SW = `// Kitchen screen service worker: install support only. Caches nothing; every request (pages, /k/api/*) goes straight to the network.
self.addEventListener("install",()=>self.skipWaiting());
self.addEventListener("activate",e=>e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(x=>x.startsWith("kiosk")).map(x=>caches.delete(x)))).then(()=>self.clients.claim())));
self.addEventListener("fetch",()=>{});`;
export function kioskManifest() {
  const m = JSON.parse(ASSETS["/manifest.webmanifest"].body);
  return { ...m, id: "/k/", name: "Chores Board", short_name: "Chores Board", description: "Kitchen screen: view-only chores board.", start_url: "/k/", scope: "/k/", display: "fullscreen", display_override: ["fullscreen", "standalone"],
    icons: m.icons.map((i) => ({ ...i, src: "/k" + i.src })) };
}
export async function kioskRoutes(req, env, url, p) {
  if (!Pair.enabled(env)) return new Response("Not found", { status: 404, headers: SEC });
  if (req.method === "GET" || req.method === "HEAD") {
    if (p === "/k/manifest.webmanifest") return new Response(JSON.stringify(kioskManifest()), { headers: { ...SEC, "content-type": "application/manifest+json", "cache-control": "no-cache" } });
    if (p === "/k/sw.js") return new Response(KIOSK_SW, { headers: { ...SEC, "content-type": "application/javascript", "cache-control": "no-cache", "service-worker-allowed": "/k/" } });
    if (KIOSK_PUBLIC[p]) { const a = ASSETS[KIOSK_PUBLIC[p]]; return new Response(Uint8Array.from(atob(a.body), (c) => c.charCodeAt(0)), { headers: { ...SEC, "content-type": a.type, "cache-control": "public, max-age=86400" } }); }
  }
  if (p === "/k/rotate" && req.method === "POST") { const r = await Pair.rotateDevice(env, req); if (!r) return json({ error: "not paired" }, 403);
    return new Response(JSON.stringify({ ok: true }), { headers: { ...SEC, "content-type": "application/json", "set-cookie": Pair.deviceCookie(r.key), "cache-control": "no-store" } }); }
  const pm = /^\/k\/pair\/([0-9a-f]{64})$/.exec(p);
  if (pm) { //: GET/HEAD never redeem (link previews, Safe Links, scanners); only the button's POST does
    if (req.method === "HEAD") return new Response(null, { status: 200, headers: { ...SEC, "cache-control": "no-store" } });
    if (req.method === "GET") {
      if (!(await Pair.pairingPending(env, pm[1]))) return page("This pairing link has already been used or has expired. Ask a guardian for a new one.", 403);
      return page(`<form method="post" action="/k/pair/${pm[1]}"><p>Tap the button to show the chores board on this screen. It will only be able to view the board.</p><button type="submit" style="font-size:24px;padding:14px 28px">Pair this screen</button></form>`, 200);
    }
    if (req.method !== "POST") return json({ error: "read-only kiosk" }, 403);
    if (Pair.isPreviewAgent(req.headers.get("user-agent"))) return page("This link has to be opened on the screen itself.", 403);
    const rec = await Pair.consumePairing(env, pm[1]);
    if (!rec) return page("This pairing link has already been used or has expired. Ask a guardian for a new one.", 403);
    const { key } = await Pair.registerDevice(env, rec);
    return new Response(null, { status: 303, headers: { ...SEC, location: "/k/", "set-cookie": Pair.deviceCookie(key), "cache-control": "no-store" } });
  }
  if (req.method !== "GET") return json({ error: "read-only kiosk" }, 403);
  const dev = await Pair.deviceFrom(req, env);
  if (!dev) return page("This screen isn't paired. Ask a guardian to create a pairing link in Settings.", 403);
  if (p === "/k" || p === "/k/") {
    const h = ASSETS["/index.html"].body.replace(/"\/(app\.css|app\.js|queue\.js|help\.js|chores\.js|icon-192\.png)/g, '"/k/$1').replace(/<link rel="manifest"[^>]*>/, '<link rel="manifest" href="/k/manifest.webmanifest">').replace(/href="\/apple-touch-icon\.png"/, 'href="/k/apple-touch-icon.png"').replace("<title>Household Chores &amp; Allowance</title>", "<title>Chores Board</title>");
    return new Response(h, { headers: { ...SEC, "content-type": "text/html; charset=utf-8", "cache-control": "no-cache" } });
  }
  if (KIOSK_ASSETS[p]) { const a = ASSETS[KIOSK_ASSETS[p]];
    return new Response(a.b64 ? Uint8Array.from(atob(a.body), (c) => c.charCodeAt(0)) : a.body, { headers: { ...SEC, "content-type": a.type, "cache-control": "public, max-age=300" } }); }
  if (p === "/k/api/version") return json({ version: VERSION });
  if (p === "/k/api/state") {
    const store = new Store(env.DB), hid = dev.household, h = await store.loadHousehold(hid); // pairing (off) is household-scoped
    if (!hid || !h || !h.children.length) return json({ error: "not set up" }, 409);
    const c = h.children.find((x) => x.id === url.searchParams.get("child")) || h.children[0], cs = store.child(hid, c.id);
    const ad = { name: h.example ? "fixture" : "d1", readLog: () => cs.readLog(), demoNow: () => h.demoNow };
    const st = await buildState(ad, cs, store, hid, url, { role: "kiosk", name: "Kitchen screen", email: "" });
    return json(Pair.kioskView(st));
  }
  return json({ error: "kiosk key is view-only" }, 403); // settings, photos, marks, anything else
}

// ---- Release 1: "Reset all data" (typed RESET) with a server-side snapshot per reset, and undo ----
const SNAP = "resetsnap:", IDX = "resetsnap-idx:";
async function kvIdx(env, email) { try { return JSON.parse((await env.KV.get(IDX + email)) || "[]"); } catch { return []; } }
/** Snapshot one household to KV (D1 rows, KV options). Returns the index entry. */
export async function snapshotHousehold(env, store, hid, me, why) {
  const dump = await dumpHousehold(store, hid), kv = { hopts: await env.KV.get(`hopts:${hid}`) }; // photo proof removed: no photo bytes are kept
  const takenAt = new Date().toISOString(), id = takenAt.replace(/[^0-9]/g, "").slice(0, 14) + "-" + crypto.randomUUID().slice(0, 6);
  const name = (dump.households[0] || {}).name || "";
  await env.KV.put(SNAP + id, JSON.stringify({ kind: "reset-snapshot", format: 1, id, takenAt, by: me.email, why, hid, name, dump, kv }), { expirationTtl: SNAPSHOT_TTL }); // retention: 90 days
  const entry = { id, takenAt, by: me.email, why, hid, name, counts: Object.fromEntries(Object.entries(dump).map(([k, v]) => [k, v.length])) };
  const emails = new Set([me.email, ...dump.users.map((u) => u.email)]);
  for (const e of emails) { const l = await kvIdx(env, e); l.unshift(entry); await env.KV.put(IDX + e, JSON.stringify(l.slice(0, 50))); }
  return entry;
}
/** Delete everything for one household: D1 rows, KV options, and any legacy photo bytes (cleanup only). (The live-sync DO keeps no stored state; open screens are told to reload.) */
export async function wipeHousehold(env, store, hid) {
  const photos = await store.all(`SELECT id FROM photos WHERE household_id=?`, hid);
  await store.deleteHousehold(hid);
  try { for (const t of ["push_subscriptions", "alert_settings", "alert_sent"]) await store.run(`DELETE FROM ${t} WHERE household_id=?`, hid); } catch { /* tables absent before migration 0003 */ }
  if (env.KV.delete) { await env.KV.delete(`hopts:${hid}`); for (const ph of photos) await env.KV.delete("photo:" + ph.id); if (hid === LEGACY.id) await env.KV.delete("overlay-log"); }
}
async function resetRoutes(req, env, ectx, ctx, me, p) {
  const store = ctx.store;
  if (p === "/api/reset-all" && req.method === "POST") {
    const b = await readBody(req); if (!b || b.confirm !== "RESET") return json({ error: "Type RESET exactly to erase all household data." }, 400);
    if (!ctx.hid) return json({ error: "Nothing to reset yet" }, 409);
    const snap = await snapshotHousehold(env, store, ctx.hid, me, "reset");
    await wipeHousehold(env, store, ctx.hid);
    notify(env, ectx, ctx.hid);
    return json({ ok: true, snapshot: snap.id, takenAt: snap.takenAt });
  }
  if (p === "/api/reset-all/snapshots" && req.method === "GET") return json({ snapshots: await kvIdx(env, me.email) });
  if (p === "/api/reset-all/undo" && req.method === "POST") {
    const b = (await readBody(req)) || {}, list = await kvIdx(env, me.email), entry = b.id ? list.find((x) => x.id === b.id) : list.find((x) => x.why === "reset");
    if (!entry) return json({ error: "No reset snapshot to undo" }, 404);
    const snap = JSON.parse((await env.KV.get(SNAP + entry.id)) || "null"); if (!snap) return json({ error: "snapshot missing" }, 404);
    let saved = null; // whatever was set up since the reset is snapshotted too, then replaced
    for (const h of await store.householdsFor(me.email)) { saved = (await snapshotHousehold(env, store, h.id, me, "before-undo")).id; await wipeHousehold(env, store, h.id); }
    if (await store.household(snap.hid)) { saved = (await snapshotHousehold(env, store, snap.hid, me, "before-undo")).id; await wipeHousehold(env, store, snap.hid); }
    const rows = await restoreDump(store, { ...snap.dump, photos: [] }); // photo proof removed: never restore photo rows
    if (snap.kv.hopts) await env.KV.put(`hopts:${snap.hid}`, snap.kv.hopts);
    await store.audit(snap.hid, "reset", me, { mode: "undo", snapshot: entry.id, savedFirst: saved, household: snap.name, children: (snap.dump.children || []).map((c) => c.display_name) });
    notify(env, ectx, snap.hid);
    return json({ ok: true, restored: entry.id, rows, savedFirst: saved, household: snap.name });
  }
  return null;
}
