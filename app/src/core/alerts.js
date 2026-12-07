// Overdue alerts + heads-ups. Pure: decides WHAT to send; src/api/alerts.js sends it.
import { activeChores, cell, foldLog, settingsFor, weekOf, dow, dayExcuse } from "./rules.js";
import { choreLabel } from "./chores.js";

/** Default due time per time-of-day slot when a chore has no set time and no "by 8 PM" deadline. */
export const SLOT_DUE = { Morning: "08:00", Afternoon: "17:00", Evening: "20:00", Bedtime: "21:00", Anytime: "21:00" };
export const DEFAULT_ALERTS = Object.freeze({ leadMin: 15, graceMin: 0, quiet: { enabled: false, start: "21:30", end: "07:00" }, guardianOverdue: {}, childHeadsUp: {}, childOverdue: {} });
export const LEADS = [null, 5, 10, 15, 30, 60]; // null = "No heads-up"
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const toMin = (t) => +t.slice(0, 2) * 60 + +t.slice(3, 5);
export const fmt12 = (t) => { const h = +t.slice(0, 2), m = t.slice(3, 5); return `${h % 12 || 12}:${m} ${h < 12 ? "AM" : "PM"}`; };

/** "by 8 PM", "by 7:30am", "8:15 PM" -> "HH:MM" (or ""). */
export function parseDeadline(s) {
  const m = /(\d{1,2})(?::(\d{2}))?\s*([ap])\.?\s*m\b/i.exec(String(s || "")); if (!m) return "";
  let h = +m[1] % 12; if (m[3].toLowerCase() === "p") h += 12; const mm = m[2] ? +m[2] : 0; if (h > 23 || mm > 59) return "";
  return String(h).padStart(2, "0") + ":" + String(mm).padStart(2, "0");
}
/** Due time of one check-off item (slot): set time > deadline text (single-slot chores only) > slot default. */
export function dueOf(item, s, date) {
  if (item.slot === "Custom" && HHMM.test(item.time || "")) return item.time;
  if ((!item.slots || item.slots.length <= 1) && parseDeadline(item.deadline)) return parseDeadline(item.deadline);
  const st = s && s.slotTimes && date ? s.slotTimes[[0, 6].includes(new Date(date + "T12:00:00Z").getUTCDay()) ? "weekend" : "weekday"] : null; // guardian Default times
  return (st && (st[item.group] || st[item.slot])) || SLOT_DUE[item.group] || SLOT_DUE[item.slot] || SLOT_DUE.Anytime;
}
export function inQuiet(q, nowHHMM) {
  if (!q || !q.enabled) return false; const n = toMin(nowHHMM), a = toMin(q.start), b = toMin(q.end);
  return a <= b ? n >= a && n < b : n >= a || n < b;
}

/**
 * Child alerts are LOCKED unless the server flag says otherwise. The flag is the Worker var CHILD_ALERTS === "unlocked"
 * AND the child has sign-in access (READERS non-empty). Changing either needs a separate approved deploy; nothing in the app can.
 */
export const childAlertsUnlocked = (env) => !!env && env.CHILD_ALERTS === "unlocked" && String((env.READERS || "") + "," + (env.CHILD_LOGINS || "")).split(",").some((e) => e.trim());

/** Validate alert settings from the client. While locked, any child toggle turned on is refused. */
export function validateAlerts(x, { guardians = [], children = [], unlocked = false } = {}) {
  x = x || {};
  const lead = x.leadMin === null || x.leadMin === "none" ? null : +x.leadMin; if (!LEADS.includes(lead)) throw new Error("heads-up lead time");
  const grace = +x.graceMin; if (!Number.isInteger(grace) || grace < 0 || grace > 120) throw new Error("grace period must be 0-120 minutes");
  const q = x.quiet || {}; if (q.enabled && !(HHMM.test(q.start) && HHMM.test(q.end))) throw new Error("quiet hours need a start and end time");
  const pick = (m, ids) => Object.fromEntries(ids.filter((id) => m && id in m).map((id) => [id, !!m[id]]));
  const out = { leadMin: lead, graceMin: grace, quiet: { enabled: !!q.enabled, start: HHMM.test(q.start) ? q.start : "21:30", end: HHMM.test(q.end) ? q.end : "07:00" },
    guardianOverdue: pick(x.guardianOverdue, guardians.map((g) => g.email)),
    childHeadsUp: pick(x.childHeadsUp, children.map((c) => c.id)), childOverdue: pick(x.childOverdue, children.map((c) => c.id)),
    childPrefs: Object.fromEntries(children.filter((c) => x.childPrefs && x.childPrefs[c.id]).map((c) => [c.id, validateChildPref(x.childPrefs[c.id])])) };
  if (!unlocked && [...Object.values(out.childHeadsUp), ...Object.values(out.childOverdue)].some(Boolean)) throw new Error("Child alerts are locked off");
  return out;
}
/** A child's own reminder timing (set on her 'My settings' screen). Overrides the household lead/grace for HER alerts only. */
export function validateChildPref(p) {
  p = p || {}; const lead = p.leadMin === null || p.leadMin === "none" ? null : +p.leadMin; if (!LEADS.includes(lead)) throw new Error("heads-up lead time");
  const om = +p.overdueMin; if (!Number.isInteger(om) || om < 0 || om > 120) throw new Error("overdue alert must be 0-120 minutes after the due time");
  return { leadMin: lead, overdueMin: om };
}
export const guardianOn = (a, email) => (a.guardianOverdue && email in a.guardianOverdue ? !!a.guardianOverdue[email] : true); // default ON
export const childOn = (a, kind, cid, unlocked) => unlocked && !!(a[kind] || {})[cid]; // default OFF, and always OFF while locked

/**
 * Plan the alerts due right now for one child.
 * Returns [{type:'overdue'|'headsup', audience:'guardians'|'child', item, label, due, text}]; caller dedupes via alert_sent.
 * A trigger fires on the first cron run at/after its time, up to `windowMin` later (missed runs catch up, stale ones don't).
 */
export function planChild({ child, timeline, log, now, alerts, unlocked, windowMin = 60 }) {
  const today = now.slice(0, 10), hhmm = now.slice(11, 16), n = toMin(hhmm);
  const s = settingsFor(timeline, weekOf(today));
  if (dayExcuse(s, today, child && child.id)) return []; // excused day (whole day or range, this child or all kids): no heads-ups, no overdue alerts
  if (!s || !s.chores || !s.chores.length) return [];
  if (today < s.season.start) return [];
  if (inQuiet(alerts.quiet, hhmm)) return [];
  const { daily } = foldLog(log), out = [];
  for (const it of activeChores(s)) {
    if (!it.days.includes(dow(today))) continue;
    if (cell(daily, today, it, s, child && child.id) !== "") continue; // done, needs-redo, excused or not today: nothing to nag about
    const due = dueOf(it, s, today), d = toMin(due), label = choreLabel({ name: it.name, room: it.room });
    const hit = (t) => n >= t && n < t + windowMin;
    if (hit(d + alerts.graceMin)) {
      out.push({ type: "overdue", audience: "guardians", item: it.name, label, due, text: `Overdue: ${label} for ${child.name} (due ${fmt12(due)}).` });
    }
    const cp = (alerts.childPrefs || {})[child.id], cGrace = cp ? cp.overdueMin : alerts.graceMin, cLead = cp ? cp.leadMin : alerts.leadMin;
    if (hit(d + cGrace)) {
      if (childOn(alerts, "childOverdue", child.id, unlocked)) out.push({ type: "overdue", audience: "child", item: it.name, label, due, text: `${label} was due at ${fmt12(due)}. Tap to check it off.` });
    }
    if (cLead != null && childOn(alerts, "childHeadsUp", child.id, unlocked) && hit(d - cLead) && n < d)
      out.push({ type: "headsup", audience: "child", item: it.name, label, due, text: `Heads-up: ${label} is due at ${fmt12(due)}.` });
  }
  return out;
}
