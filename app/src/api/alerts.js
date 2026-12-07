// Alerts API + 5-minute cron sender. Every route here sits behind Access (called after identity).
import { DEFAULT_ALERTS, validateAlerts, validateChildPref, LEADS, planChild, guardianOn, childAlertsUnlocked } from "../core/alerts.js";
import { sendPush, pushEndpointOk } from "./push.js";

export const MAX_SENDS_PER_RUN = 5; // free plan (10 ms CPU): measured ~1.3 ms CPU per send locally; leftovers go out on the next 5-min run
const iso = () => new Date().toISOString();
const clone = (o) => JSON.parse(JSON.stringify(o));

export async function loadAlerts(store, hid) {
  const r = hid && (await store.first(`SELECT settings FROM alert_settings WHERE household_id=?`, hid));
  return { ...clone(DEFAULT_ALERTS), ...(r ? JSON.parse(r.settings) : {}) };
}
/** The rule that keeps child subscriptions silent: only kind 'guardian', or kind 'child' when the server flag is unlocked. */
export const deliverable = (sub, unlocked) => sub.kind === "guardian" || (sub.kind === "child" && unlocked === true);

export async function alertRoutes(req, env, p, { json, readBody, writer, hid, h, me, store, childId = null }) {
  if (!p.startsWith("/api/alerts")) return null;
  const unlocked = childAlertsUnlocked(env);
  if (!hid || !h) return json({ error: "Finish setup first" }, 409);
  if (p === "/api/alerts" && req.method === "GET") {
    const mine = await store.all(`SELECT kind FROM push_subscriptions WHERE household_id=? AND email=? AND disabled_at IS NULL`, hid, me.email);
    const base = { publicKey: env.VAPID_PUBLIC || "", childLocked: !unlocked, myKind: writer ? "guardian" : childId ? "child" : "viewer", mySubscriptions: mine.length, canEnable: writer || (!!childId && unlocked) };
    if (!writer) return json(base);
    return json({ ...base, settings: await loadAlerts(store, hid), guardians: h.guardians.filter((g) => g.role === "parent").map((g) => ({ email: g.email, name: g.name })),
      children: h.children.map((c) => ({ id: c.id, name: c.name })) });
  }
  if (p === "/api/alerts" && req.method === "PUT") {
    if (!writer) return json({ error: "guardians only" }, 403);
    const b = await readBody(req); if (!b) return json({ error: "bad json" }, 400);
    if (b.settings && typeof b.settings === "object") b.settings.childPrefs = (await loadAlerts(store, hid)).childPrefs || {}; // children set their own timing; guardians see it, the guardian form never overwrites it
    let s; try { s = validateAlerts(b.settings, { guardians: h.guardians, children: h.children, unlocked }); } catch (e) { return json({ error: String(e.message) }, 400); }
    await store.run(`INSERT INTO alert_settings (household_id,settings,updated_by,updated_at) VALUES (?,?,?,?) ON CONFLICT(household_id) DO UPDATE SET settings=excluded.settings, updated_by=excluded.updated_by, updated_at=excluded.updated_at`,
      hid, JSON.stringify(s), me.email, iso());
    return json({ ok: true, settings: s });
  }
  if (p === "/api/alerts/mine") { // child 'My settings': ONLY her own heads-up / overdue switches + timing
    if (writer || !childId) return json({ error: "children only" }, 403);
    const cur = await loadAlerts(store, hid), mine = await store.all(`SELECT kind FROM push_subscriptions WHERE household_id=? AND email=? AND kind='child' AND child_id=? AND disabled_at IS NULL`, hid, me.email, childId);
    const view = (a) => { const cp = (a.childPrefs || {})[childId] || { leadMin: a.leadMin, overdueMin: a.graceMin };
      return { publicKey: env.VAPID_PUBLIC || "", locked: !unlocked, mySubscriptions: mine.length, leads: LEADS, headsUp: !!(a.childHeadsUp || {})[childId], overdue: !!(a.childOverdue || {})[childId], leadMin: cp.leadMin, overdueMin: cp.overdueMin }; };
    if (req.method === "GET") return json(view(cur));
    if (req.method === "PUT") {
      if (!unlocked) return json({ error: "Alerts for children are locked off" }, 403);
      const b = await readBody(req); if (!b) return json({ error: "bad json" }, 400);
      let pref; try { pref = validateChildPref({ leadMin: b.leadMin, overdueMin: b.overdueMin }); } catch (e) { return json({ error: String(e.message) }, 400); }
      const next = clone(cur); // only this child's keys change
      next.childHeadsUp = { ...(next.childHeadsUp || {}), [childId]: !!b.headsUp }; next.childOverdue = { ...(next.childOverdue || {}), [childId]: !!b.overdue };
      next.childPrefs = { ...(next.childPrefs || {}), [childId]: pref };
      let s; try { s = validateAlerts(next, { guardians: h.guardians, children: h.children, unlocked }); } catch (e) { return json({ error: String(e.message) }, 400); }
      await store.run(`INSERT INTO alert_settings (household_id,settings,updated_by,updated_at) VALUES (?,?,?,?) ON CONFLICT(household_id) DO UPDATE SET settings=excluded.settings, updated_by=excluded.updated_by, updated_at=excluded.updated_at`,
        hid, JSON.stringify(s), me.email, iso());
      return json({ ok: true, ...view(s) });
    }
    return json({ error: "Not found" }, 404);
  }
  if (p === "/api/alerts/subscribe" && req.method === "POST") {
    const b = await readBody(req); const ep = b && b.endpoint, k = (b && b.keys) || {};
    if (!pushEndpointOk(ep) || !/^[A-Za-z0-9_-]{80,100}$/.test(k.p256dh || "") || !/^[A-Za-z0-9_-]{20,24}$/.test(k.auth || "")) return json({ error: "bad subscription" }, 400);
    const kind = writer ? "guardian" : "child";
    if (kind === "child" && !unlocked) return json({ error: "Alerts for children are locked off" }, 403);
    if (kind === "child" && !childId) return json({ error: "View-only accounts can't get alerts" }, 403); // only a linked child sign-in
    await store.run(`INSERT INTO push_subscriptions (id,household_id,email,kind,child_id,endpoint,p256dh,auth,created_at,disabled_at) VALUES (?,?,?,?,?,?,?,?,?,NULL)
      ON CONFLICT(endpoint) DO UPDATE SET household_id=excluded.household_id, email=excluded.email, kind=excluded.kind, child_id=excluded.child_id, p256dh=excluded.p256dh, auth=excluded.auth, disabled_at=NULL`,
      "ps_" + crypto.randomUUID().slice(0, 12), hid, me.email, kind, kind === "child" ? childId : null, ep, k.p256dh, k.auth, iso());
    return json({ ok: true, kind });
  }
  if (p === "/api/alerts/unsubscribe" && req.method === "POST") {
    const b = (await readBody(req)) || {}; await store.run(`DELETE FROM push_subscriptions WHERE endpoint=? AND email=?`, String(b.endpoint || ""), me.email); return json({ ok: true });
  }
  if (p === "/api/alerts/test" && req.method === "POST") {
    if (!writer && !(childId && unlocked)) return json({ error: "guardians only" }, 403); // a linked child (alerts unlocked) may test only her OWN phone
    const subs = writer ? await store.all(`SELECT * FROM push_subscriptions WHERE household_id=? AND email=? AND kind='guardian' AND disabled_at IS NULL`, hid, me.email)
      : await store.all(`SELECT * FROM push_subscriptions WHERE household_id=? AND email=? AND kind='child' AND child_id=? AND disabled_at IS NULL`, hid, me.email, childId);
    if (!subs.length) return json({ error: "Tap Enable alerts on this phone first" }, 409);
    const res = await sendAll(env, store, subs.map((s) => ({ sub: s, payload: { title: "Chores", body: "Test alert: alerts are working on this phone.", tag: "test:" + Date.now(), url: "/" } })), unlocked);
    return json({ ok: res.sent > 0, ...res });
  }
  return json({ error: "Not found" }, 404);
}

async function sendAll(env, store, jobs, unlocked) {
  let sent = 0, failed = 0, gone = 0, blocked = 0;
  const ok = jobs.filter((j) => { if (deliverable(j.sub, unlocked)) return true; blocked++; return false; }); // belt and braces: never a child sub while locked
  const rs = await Promise.all(ok.map((j) => sendPush(env, j.sub, j.payload).catch((e) => ({ ok: false, status: 0, error: String(e) }))));
  for (let i = 0; i < rs.length; i++) { if (rs[i].ok) sent++; else failed++; if (rs[i].gone) { gone++; await store.run(`UPDATE push_subscriptions SET disabled_at=? WHERE id=?`, iso(), ok[i].sub.id); } }
  return { sent, failed, gone, blocked };
}

/** Cron (every 5 min): plan + send. nowET() wall clock "YYYY-MM-DDTHH:MM". Returns stats incl. wall-clock ms. */
export async function runAlerts(env, store, nowET, { max = MAX_SENDS_PER_RUN } = {}) {
  const t0 = Date.now(), unlocked = childAlertsUnlocked(env), now = nowET(), today = now.slice(0, 10);
  const hhs = await store.all(`SELECT DISTINCT s.household_id id FROM push_subscriptions s JOIN households h ON h.id=s.household_id WHERE s.disabled_at IS NULL AND h.kind='live'`);
  const jobs = []; let planned = 0;
  for (const { id: hid } of hhs) {
    const h = await store.loadHousehold(hid); if (!h) continue;
    const alerts = await loadAlerts(store, hid);
    const subs = (await store.all(`SELECT * FROM push_subscriptions WHERE household_id=? AND disabled_at IS NULL`, hid)).filter((s) => deliverable(s, unlocked));
    if (!subs.length) continue;
    const gEmails = new Set(h.guardians.filter((g) => g.role === "parent").map((g) => g.email));
    for (const c of h.children) {
      const cs = store.child(hid, c.id), timeline = await cs.timeline(); if (!timeline.length) continue;
      const log = (await store.all(`SELECT date, chore, status FROM marks WHERE household_id=? AND child_id=? AND date=? ORDER BY seq`, hid, c.id, today)).map((r) => ({ date: r.date, group: r.chore, status: r.status }));
      for (const a of planChild({ child: c, timeline, log, now, alerts, unlocked })) {
        planned++;
        const to = a.audience === "guardians" ? subs.filter((s) => s.kind === "guardian" && gEmails.has(s.email) && guardianOn(alerts, s.email))
          : subs.filter((s) => s.kind === "child" && s.child_id === c.id && unlocked);
        if (!to.length || (jobs.length && jobs.length + to.length > max)) continue; // whole alert or nothing; retried next run (60-min window)
        const r = await store.run(`INSERT OR IGNORE INTO alert_sent (household_id,child_id,day,item,type,audience,sent_at) VALUES (?,?,?,?,?,?,?)`, hid, c.id, today, a.item, a.type, a.audience, iso());
        if (!(r && r.meta && r.meta.changes)) continue; // already sent today
        for (const s of to) if (jobs.length < max) jobs.push({ sub: s, payload: { title: a.type === "overdue" ? "Chore overdue" : "Chore heads-up", body: a.text, tag: `${a.type}:${c.id}:${a.item}:${today}`, url: "/" } });
      }
    }
  }
  const res = await sendAll(env, store, jobs, unlocked);
  await store.run(`DELETE FROM alert_sent WHERE day < ?`, new Date(Date.parse(today) - 7 * 864e5).toISOString().slice(0, 10)); // keep a week
  return { households: hhs.length, planned, jobs: jobs.length, ...res, ms: Date.now() - t0 };
}

/** Instant push to the household's guardians (child marked a chore done / PIN lockout)..
 *  Guardian subscriptions only (never a child device), respects each guardian's alerts toggle, at most MAX_SENDS_PER_RUN pushes. */
export async function notifyGuardians(env, store, hid, h, { title, body, tag, url = "/" }) {
  try {
    const alerts = await loadAlerts(store, hid), gEmails = new Set(h.guardians.filter((g) => g.role === "parent").map((g) => g.email));
    const subs = (await store.all(`SELECT * FROM push_subscriptions WHERE household_id=? AND kind='guardian' AND disabled_at IS NULL`, hid))
      .filter((s) => gEmails.has(s.email) && guardianOn(alerts, s.email)).slice(0, MAX_SENDS_PER_RUN);
    if (!subs.length) return { sent: 0, failed: 0, gone: 0, blocked: 0 };
    return await sendAll(env, store, subs.map((s) => ({ sub: s, payload: { title, body, tag, url } })), false);
  } catch (e) { return { sent: 0, failed: 1, error: String(e && e.message || e).slice(0, 80) }; }
}
