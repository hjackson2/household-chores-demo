import { findDuplicates, ROOMS } from "./chores.js";
// Pure, settings-driven rules engine. Defaults mirror the 'Weekly' + child's 'Week' formulas in the chores sheet.
const MS = 86400000;
const toUTC = (s) => Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10));
export const addDays = (s, n) => new Date(toUTC(s) + n * MS).toISOString().slice(0, 10);
export const dow = (s) => new Date(toUTC(s)).getUTCDay();
export const weekOf = (s) => addDays(s, -dow(s));

export const DEFAULT_SETTINGS = Object.freeze({
  weekly: 12, perMiss: 1, deductionCap: 8, minPayout: 4, groups: [],
  bonus: { enabled: true, amount: 3, requireComplete: true },
  screen: { start: 3, max: 3, cutThreshold: 10, cutHours: 1, restoreOnPerfect: 1 },
  chores: [], // empty on purpose: a household with no saved settings has NO chores (no preset fallback)
  payoutDow: 0,
  practiceWeeks: [], practicePayout: 12,
  talkFlag: { enabled: false, chore: "" },
  summaries: { nightly: "20:30", sunday: "18:00" }, // shown only; sending is the (unstarted) calendar phase
  exceptions: [], // [{date, to?, childId?, reason, chores: [] (empty = all)}] -> cells count as Excused. `to` = inclusive end date; no childId = all kids
  kiosk: { theme: "auto", dim: true, dimStart: 21, dimEnd: 6 },
  season: { start: "2026-10-25", lastWeek: "2026-12-20" },
  // Suggested
  lockAfterDays: 7, // Suggested: edits to a week lock N days after it ends (0 = never lock)
  excusedReviewThreshold: 4, // Suggested: flag the week for review when excused cells exceed this
  savingsPct: 0, // Suggested: show part of the payout as "to savings" (display only, no money moves)
});
export const clone = (o) => JSON.parse(JSON.stringify(o));

/** timeline: [{effectiveFrom: weekStart, settings}] sorted asc. Returns the settings in force for a week. */
export function settingsFor(timeline, weekStart) {
  let s = null;
  for (const v of timeline || []) if (v.effectiveFrom <= weekStart) s = v.settings;
  return s || (timeline && timeline[0] && timeline[0].settings) || DEFAULT_SETTINGS;
}
/** No saved settings -> empty settings (no chores). Not validated: validation requires >= 1 chore, and empty is a legit "not set up" state. */
export const defaultTimeline = () => [{ effectiveFrom: DEFAULT_SETTINGS.season.start, settings: clone(DEFAULT_SETTINGS) }];
export const SLOTS = ["Morning", "Afternoon", "Evening", "Bedtime"];
export const SLOT_NAMES = { Morning: "Morning", Afternoon: "After school", Evening: "Evening", Bedtime: "Bedtime", Custom: "Set time", Anytime: "Any time" };
const bucketOf = (t) => { const h = +t.slice(0, 2); return h < 12 ? 0 : h < 17 ? 1 : h < 21 ? 2 : 3; };
/** Time-of-day group a slot belongs to (custom times fall into the matching group). */
export const groupOf = (sl) => sl.label === "Custom" ? SLOTS[bucketOf(sl.time)] : sl.label === "Anytime" ? "Anytime" : sl.label;
const slotRank = (sl) => sl.label === "Custom" ? bucketOf(sl.time) + 0.5 + (+sl.time.slice(0, 2) * 60 + +sl.time.slice(3)) / 10000 : sl.label === "Anytime" ? 99 : SLOTS.indexOf(sl.label);
/** Expand chores into check-off items: one per time slot (single-slot chores keep their plain name, so old logs still match). */
export function expandItems(s) {
  const out = [];
  for (const c of s.chores) {
    if (c.paused || c.deleted) continue;
    const slots = c.slots && c.slots.length ? c.slots : [{ label: "Anytime" }];
    for (const sl of slots) {
      const tag = sl.label === "Custom" ? sl.time : SLOT_NAMES[sl.label] || sl.label;
      out.push({ ...c, name: slots.length > 1 ? `${c.name} (${tag})` : c.name, chore: c.name, slot: sl.label, group: groupOf(sl), time: sl.time || "", rank: slotRank(sl) });
    }
  }
  return out.sort((a, b) => a.rank - b.rank);
}
export const activeChores = expandItems;
export function seasonWeeks(s) { const out = []; for (let w = s.season.start; w <= s.season.lastWeek; w = addDays(w, 7)) out.push(w); return out; }

/** Does exception e cover this date (and child)? `to` makes it an inclusive range; no childId = every child. */
export const excuseCovers = (e, date, cid) => (e.to ? date >= e.date && date <= e.to : e.date === date) && (!e.childId || !cid || e.childId === cid);
/** Whole-day excuse = no chore list (all chores). */
export const wholeDay = (e) => !!e && (!e.chores || !e.chores.length);
export const excuseFor = (s, date, chore, cid) => (s.exceptions || []).find((e) => excuseCovers(e, date, cid) && (wholeDay(e) || e.chores.includes(chore.name) || e.chores.includes(chore.chore)));
/** The whole-day (or range) excuse in force for this child on this date, if any. */
export const dayExcuse = (s, date, cid) => (s && s.exceptions || []).find((e) => wholeDay(e) && excuseCovers(e, date, cid)) || null;
/** Cell code for a date/chore: 'P','F','E','N/A' or '' (pending). A chore already Done on a whole-day excused day stays Done. */
export function cell(daily, date, chore, s = DEFAULT_SETTINGS, cid = null) {
  if (!chore.days.includes(dow(date))) return "N/A";
  const ex = excuseFor(s, date, chore, cid), v = (daily[date] && daily[date][chore.name]) || "";
  if (ex) return wholeDay(ex) && v === "P" ? "P" : "E";
  return v;
}
export function currentWeekStart(today, s = DEFAULT_SETTINGS) {
  const sun = weekOf(today);
  return sun < s.season.start ? s.season.start : sun > s.season.lastWeek ? s.season.lastWeek : sun;
}

/** Compute every week of the season. daily: {date:{choreName:code}}, laundry: {weekStart:'Y'|'N'|''} */
export function computeWeeks(daily, laundry = {}, timeline = defaultTimeline(), cid = null) {
  const base = settingsFor(timeline, timeline[0] ? timeline[0].effectiveFrom : "0000");
  const out = [];
  seasonWeeks(base).forEach((start, i) => {
    const s = settingsFor(timeline, start), end = addDays(start, 6), chores = activeChores(s);
    let fails = 0, talkMisses = 0, filled = 0, excused = 0, groupSaved = 0, pending = 0;
    const gOf = groupIndex(s);
    for (let d = 0; d < 7; d++) {
      const date = addDays(start, d), hit = new Set();
      for (const c of chores) {
        const v = cell(daily, date, c, s, cid);
        if (v === "R") { pending++; continue; } // waiting for guardian review: not done, not a miss
        if (v !== "") filled++;
        if (v === "E" && !wholeDay(excuseFor(s, date, c, cid))) excused++; // whole-day / range excuses don't count toward the review flag
        if (v === "F") {
          const g = gOf.get(c.chore || c.name);
          if (g && g.mode === "one" && hit.has(g.name)) groupSaved++; else fails++; // a 'fail together' group counts once per day
          if (g) hit.add(g.name);
          if (s.talkFlag.enabled && talkSet(s).has(c.chore || c.name)) talkMisses++; // each flagged chore counts on its own
        }
      }
    }
    const misses = fails; // laundry is a regular chore now (no separate weekly laundry miss)
    const practice = (s.practiceWeeks || []).includes(start);
    const prev = i === 0 ? s.screen.start : out[i - 1].screenNext;
    const complete = filled === chores.length * 7;
    let deduction, bonus, payout, screenNext;
    if (practice) { deduction = 0; bonus = 0; payout = s.practicePayout; screenNext = prev; }
    else {
      deduction = Math.min(misses * s.perMiss, s.deductionCap);
      bonus = s.bonus.enabled && misses === 0 && pending === 0 && (!s.bonus.requireComplete || complete) ? s.bonus.amount : 0; // perfect-week bonus waits until every pending item is reviewed
      payout = Math.max(s.weekly - deduction, s.minPayout) + bonus;
      screenNext = misses > s.screen.cutThreshold ? Math.max(prev - s.screen.cutHours, 0)
        : bonus > 0 ? Math.min(prev + s.screen.restoreOnPerfect, s.screen.max) : prev;
    }
    out.push({ index: i + 1, start, end, practice, misses, nutritionMisses: talkMisses, talkMisses,
      deduction, bonus, payout, talk: talkMisses > 0, screenThisWeek: prev, screenNext, filled, complete, excused,
      review: excused > s.excusedReviewThreshold, toSavings: Math.round(payout * (s.savingsPct || 0)) / 100,
      bonusPossible: !practice && s.bonus.enabled && misses === 0, groupSaved, pending, weekly: s.weekly, chores: chores.map((c) => c.name) });
  });
  return out;
}

/** chore name -> its group. Groups with mode 'one' count as ONE miss per day however many of their chores (or slots) are missed. */
export function groupIndex(s) { const m = new Map(); for (const g of s.groups || []) for (const c of g.chores) m.set(c, g); return m; }

const CODE = { Pass: "P", Fail: "F", Excused: "E" };
/** Fold an append-only Log (row order is authoritative; last row wins) into daily grid + laundry. */
export function foldLog(log) {
  const daily = {}, laundry = {}, prev = {}, review = {};
  for (const e of log) {
    if (e.group === "Laundry") continue; // legacy weekly-laundry check-offs (pre Oct 23 2026): ignored, laundry is a regular chore now
    if (e.group === "Note") continue;
    // Child check-off with guardian review: Pending = "R" (waiting for review, counts as neither done nor missed).
    // Clear = the child undid her own pending mark (back to what it was before). SentBack = a guardian sent it back: not done again, with a note.
    const k = e.date + "\u0000" + e.group, d = (daily[e.date] ||= {}), cur = d[e.group];
    if (e.status === "Pending") { if (cur !== "R") prev[k] = cur; d[e.group] = "R"; review[k] = { state: "pending", by: e.by, ts: e.ts, note: "" }; continue; }
    if (e.status === "Clear" || e.status === "SentBack") {
      if (cur === "R") { if (e.status === "Clear" && prev[k]) d[e.group] = prev[k]; else delete d[e.group]; }
      review[k] = e.status === "SentBack" ? { state: "sentback", by: e.by, ts: e.ts, note: e.comment || "" } : undefined; continue; }
    if (!(e.status in CODE)) continue;
    d[e.group] = CODE[e.status]; delete review[k];
  }
  const reviews = Object.entries(review).filter(([, v]) => v).map(([k, v]) => { const [date, group] = k.split("\u0000"); return { date, group, ...v }; });
  return { daily, laundry, reviews };
}


const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/, DATE = /^\d{4}-\d{2}-\d{2}$/;
const num = (v, lo, hi) => { const n = Number(v); if (!Number.isFinite(n) || n < lo || n > hi) throw new Error(`out of range ${lo}-${hi}: ${v}`); return Math.round(n * 100) / 100; };
const int = (v, lo, hi) => Math.round(num(v, lo, hi));
const days = (a) => { if (!Array.isArray(a)) throw new Error("days"); return [...new Set(a.map((d) => int(d, 0, 6)))].sort(); };
const slots = (a) => { a = a || []; if (!Array.isArray(a) || a.length > 6) throw new Error("slots");
  const out = a.map((x) => { if (x.label === "Custom") { if (!HHMM.test(x.time || "")) throw new Error("custom slot needs a time"); return { label: "Custom", time: x.time }; }
    if (!SLOTS.includes(x.label)) throw new Error("bad slot " + x.label); return { label: x.label }; });
  if (new Set(out.map((x) => x.label + (x.time || ""))).size !== out.length) throw new Error("duplicate slot"); return out; };
const opt = (v, max) => String(v ?? "").trim().slice(0, max);
/** Optional room-chore checklist: up to 15 guide items (60 chars each). Only stored when used, so older chores stay byte-identical. */
const checklistOf = (c) => { const l = (Array.isArray(c.checklist) ? c.checklist : []).map((x) => opt(x, 60)).filter(Boolean).slice(0, 15);
  return { ...(c.roomChore ? { roomChore: true } : {}), ...(l.length ? { checklist: l } : {}) }; };
/** Required text with a field label so errors say exactly what's wrong (e.g. 'Chore 7 name is too long (52 characters, max 80)'). */
const str = (v, max = 80, field = "Text") => { const s = String(v ?? "").trim(); if (!s) throw new Error(`${field} is empty`);
  if (s.length > max) throw new Error(`${field} is too long (${s.length} characters, max ${max}): "${s.slice(0, 30)}…"`); return s; };
export const LIMITS = { choreName: 80, groupName: 60, reason: 120 };
/** Guardian 'Default times' per slot, weekday vs weekend. Only stored once a guardian saves them (older settings stay byte-identical). */
export const SLOT_KEYS = ["Morning", "Afternoon", "Evening", "Bedtime"];
const slotTimesOf = (t) => { if (!t || typeof t !== "object") return {};
  const one = (w, lab) => Object.fromEntries(SLOT_KEYS.map((k) => { const v = String((t[w] || {})[k] || ""); if (!HHMM.test(v)) throw new Error(`Default times: ${lab} ${k} needs a time (HH:MM)`); return [k, v]; }));
  return { slotTimes: { weekday: one("weekday", "Weekday"), weekend: one("weekend", "Weekend") } }; };
/** 'Talk with your child' flag: any number of chores (Oct 24 2026). Old saves {enabled, chore} stay byte-identical; `chores` is added only when 2+ are flagged. */
export const talkChores = (tf) => [...new Set([...(Array.isArray(tf?.chores) ? tf.chores : []), ...(tf?.chore ? [tf.chore] : [])].map((c) => String(c ?? "").trim()).filter(Boolean))];
const talkSetCache = new WeakMap();
export const talkSet = (s) => { let v = talkSetCache.get(s.talkFlag); if (!v) { v = new Set(talkChores(s.talkFlag)); talkSetCache.set(s.talkFlag, v); } return v; };
const talkFlagOf = (tf, chores) => { const all = talkChores(tf).slice(0, 30); if (all.some((c) => c.length > 80)) throw new Error("'Talk with your child' chore name is too long");
  return { enabled: !!tf?.enabled, chore: all[0] || "", ...(all.length > 1 ? { chores: all } : {}) }; };
/** Validate + normalise a full settings object (throws on bad input). */
export function validateSettings(x) {
  const s = {
    weekly: num(x.weekly, 0, 100), perMiss: num(x.perMiss, 0, 20), deductionCap: num(x.deductionCap, 0, 100), minPayout: num(x.minPayout, 0, 100),
    bonus: { enabled: !!x.bonus?.enabled, amount: num(x.bonus?.amount, 0, 50), requireComplete: !!x.bonus?.requireComplete },
    screen: { start: num(x.screen?.start, 0, 12), max: num(x.screen?.max, 0, 12), cutThreshold: int(x.screen?.cutThreshold, 0, 100), cutHours: num(x.screen?.cutHours, 0, 12), restoreOnPerfect: num(x.screen?.restoreOnPerfect, 0, 12) },
    chores: (x.chores || []).filter((c) => !(c && c.deleted && !String(c.name ?? "").trim())).map((c, i) => ({ name: str(c.name, LIMITS.choreName, `Chore ${i + 1} name`), days: days(c.days), paused: !!c.paused, deleted: !!c.deleted, slots: slots(c.slots), howTo: opt(c.howTo, 300), deadline: opt(c.deadline, 40), note: opt(c.note, 200), ...checklistOf(c), ...(c.room ? { room: ROOMS.includes(c.room) ? c.room : (() => { throw new Error("unknown room"); })() } : {}) })),
    // old saved settings may still carry `laundry: {...}` (removed weekly laundry deadline): dropped here, never stored again
    payoutDow: int(x.payoutDow, 0, 6),
    practiceWeeks: (x.practiceWeeks || []).map((w) => { if (!DATE.test(w) || dow(w) !== 0) throw new Error("practice week must be a Sunday"); return w; }),
    practicePayout: num(x.practicePayout, 0, 100),
    talkFlag: talkFlagOf(x.talkFlag, x.chores),
    summaries: { nightly: HHMM.test(x.summaries?.nightly) ? x.summaries.nightly : "20:30", sunday: HHMM.test(x.summaries?.sunday) ? x.summaries.sunday : "18:00" },
    exceptions: (x.exceptions || []).map((e, i) => { if (!DATE.test(e.date)) throw new Error(`Skip day ${i + 1}: pick a date`);
      if (e.to != null && e.to !== "" && (!DATE.test(e.to) || e.to < e.date)) throw new Error(`Skip day ${i + 1}: the end date must be on or after the start`);
      const cid = String(e.childId ?? "").trim(); if (cid.length > 64) throw new Error(`Skip day ${i + 1}: bad child`);
      return { date: e.date, ...(e.to && e.to !== e.date ? { to: e.to } : {}), ...(cid ? { childId: cid } : {}), reason: opt(e.reason, LIMITS.reason) || "Skip day", chores: (e.chores || []).map((c) => String(c ?? "").trim()).filter(Boolean).map((c) => str(c, LIMITS.choreName, `Skip day ${i + 1} chore`)) }; }),
    kiosk: { theme: ["auto", "light", "dark"].includes(x.kiosk?.theme) ? x.kiosk.theme : "auto", dim: !!x.kiosk?.dim, dimStart: int(x.kiosk?.dimStart, 0, 23), dimEnd: int(x.kiosk?.dimEnd, 0, 23) },
    season: { start: DATE.test(x.season?.start) && dow(x.season.start) === 0 ? x.season.start : DEFAULT_SETTINGS.season.start,
      lastWeek: DATE.test(x.season?.lastWeek) && dow(x.season.lastWeek) === 0 ? x.season.lastWeek : DEFAULT_SETTINGS.season.lastWeek },
    groups: (x.groups || []).slice(0, 10).map((g, i) => ({ name: str(g.name, LIMITS.groupName, `Group ${i + 1} name`), mode: g.mode === "each" ? "each" : "one", chores: [...new Set((g.chores || []).map((c) => String(c ?? "").trim()).filter(Boolean).map((c) => str(c, LIMITS.choreName, `Group "${String(g.name ?? "").trim()}" chore`)))] })),
    ...slotTimesOf(x.slotTimes),
    lockAfterDays: int(x.lockAfterDays, 0, 60), excusedReviewThreshold: int(x.excusedReviewThreshold, 0, 50), savingsPct: int(x.savingsPct, 0, 100),
  };
  if (!s.chores.filter((c) => !c.deleted).length || s.chores.length > 30) throw new Error("need at least one chore");
  if (new Set(s.chores.map((c) => c.name.toLowerCase())).size !== s.chores.length) throw new Error("duplicate chore name");
  if (s.chores.some((c) => ["laundry", "note"].includes(c.name.toLowerCase()))) throw new Error("reserved chore name (use e.g. \"Fold laundry\")");
  const dup = findDuplicates(s.chores).find((d) => d.kind === "duplicate");
  if (dup) throw new Error(`Same chore twice: "${dup.a}" and "${dup.b}" (${dup.why}). Change the room, time or days, or remove one.`);
  if (s.minPayout > s.weekly) throw new Error("floor above weekly allowance");
  const names = new Set(s.chores.map((c) => c.name)), seen = new Set();
  for (const g of s.groups) { if (g.chores.length < 1) throw new Error(`group "${g.name}" needs a chore`);
    for (const c of g.chores) { if (!names.has(c)) throw new Error(`group "${g.name}": unknown chore ${c}`); if (seen.has(c)) throw new Error(`chore ${c} is in two groups`); seen.add(c); } }
  if (new Set(s.groups.map((g) => g.name.toLowerCase())).size !== s.groups.length) throw new Error("duplicate group name");
  return s;
}
/** Flat diff for the audit log. */
export function diff(a, b, p = "") {
  if (JSON.stringify(a) === JSON.stringify(b)) return [];
  if (a && b && typeof a === "object" && typeof b === "object" && !Array.isArray(a) && !Array.isArray(b))
    return [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => p || k !== "laundry").flatMap( // "laundry" = removed setting, never a change
      (k) => diff(a[k], b[k], p ? p + "." + k : k));
  return [{ path: p, old: a ?? null, new: b ?? null }];
}
