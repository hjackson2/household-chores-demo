// generated from src/core/chores.js by build.mjs
(()=>{// Chore catalog (quick-pick) + duplicate detection. Pure; shared by the Worker (blocks exact duplicates) and the browser (warns).
const ROOMS = ["Kitchen", "Bedroom", "Bathroom", "Living room", "Laundry room", "Outdoors", "Pets", "Personal", "Anywhere"];
const A = [0, 1, 2, 3, 4, 5, 6], WD = [1, 2, 3, 4, 5];
const CATALOG = [
  ["Load dishwasher", "Kitchen", "Evening", A], ["Unload dishwasher", "Kitchen", "Morning", A], ["Wipe counters", "Kitchen", "Evening", A],
  ["Set the table", "Kitchen", "Evening", A], ["Clear the table", "Kitchen", "Evening", A], ["Take out trash", "Kitchen", "Evening", [0, 3]],
  ["Make bed", "Bedroom", "Morning", A], ["Tidy room", "Bedroom", "Evening", A], ["Put away laundry", "Bedroom", "Evening", [3]],
  ["Wipe sink", "Bathroom", "Evening", A], ["Hang towels", "Bathroom", "Morning", A], ["Clean toilet", "Bathroom", "Afternoon", [6]],
  ["Vacuum", "Living room", "Afternoon", [6]], ["Dust", "Living room", "Afternoon", [6]], ["Pick up toys", "Living room", "Bedtime", A],
  ["Fold laundry", "Laundry room", "Afternoon", [3]], ["Feed pet", "Pets", "Morning", A], ["Walk dog", "Pets", "Afternoon", A], ["Clean litter box", "Pets", "Evening", A],
  ["Water plants", "Outdoors", "Afternoon", [2, 5]], ["Take bins to curb", "Outdoors", "Evening", [0]],
  ["Brush teeth", "Personal", "Bedtime", A], ["Homework", "Personal", "Afternoon", WD], ["Practice instrument", "Personal", "Afternoon", WD], ["Pack school bag", "Personal", "Bedtime", [0, 1, 2, 3, 4]],
].map(([name, room, slot, days]) => ({ name, room, slots: [{ label: slot }], days }));

const FILL = new Set(["the", "a", "an", "up", "my", "your", "of", "out", "away", "do", "own"]);
const SYN = { garbage: "trash", rubbish: "trash", bin: "trash", bins: "trash", dish: "dishwasher", dishes: "dishwasher", hoover: "vacuum", clean: "tidy", pick: "tidy", neaten: "tidy", tidying: "tidy", bedroom: "room", dog: "pet", cat: "pet" };
const stem = (w) => (w.length > 4 && w.endsWith("ing") ? w.slice(0, -3) : w.length > 3 && w.endsWith("es") ? w.slice(0, -2) : w.length > 3 && w.endsWith("s") ? w.slice(0, -1) : w);
/** Base name: strips a trailing "(Room)" that quick-pick adds to keep names unique. */
const baseName = (n) => String(n || "").replace(/\s*\([^)]*\)\s*$/, "");
const tokens = (n) => baseName(n).toLowerCase().replace(/[^a-z0-9 ]+/g, " ").split(/\s+/).filter((w) => w && !FILL.has(w)).map((w) => SYN[w] || stem(w)).map((w) => SYN[w] || w);
const norm = (n) => tokens(n).join(" ");
const room = (c) => String(c.room || "").trim().toLowerCase();
const slotKeys = (c) => new Set((c.slots && c.slots.length ? c.slots : [{ label: "Anytime" }]).map((s) => s.label + (s.time ? "@" + s.time : "")));
const lev = (a, b) => { const d = [...Array(b.length + 1).keys()]; for (let i = 1; i <= a.length; i++) { let p = d[0]; d[0] = i; for (let j = 1; j <= b.length; j++) { const t = d[j]; d[j] = Math.min(d[j] + 1, d[j - 1] + 1, p + (a[i - 1] === b[j - 1] ? 0 : 1)); p = t; } } return d[b.length]; };
const jac = (a, b) => { const A2 = new Set(a), B2 = new Set(b); let n = 0; for (const x of A2) if (B2.has(x)) n++; return n / (new Set([...A2, ...B2]).size || 1); };
/**
 * Rule (FR-2026-10-23-01):
 *  BLOCK ("duplicate"): same normalized name AND same room AND at least one shared time slot AND at least one shared day.
 *  WARN  ("similar"):   same normalized name in another room (shared slot+day not required); same name, same room, same slot, no shared day;
 *                        or, in the same room, names that are near matches (edit distance <= 2 / >= 60% shared words) AFTER removing time-of-day words.
 *  NEVER flagged: pairs whose names carry different time-of-day words (AM vs PM, Morning vs Evening),
 *                        and the same chore in the same room at a different time slot (e.g. "Brush teeth" Morning + Bedtime).
 * Deleted and paused chores are ignored.
 */
/** Time-of-day words in a chore name. Names often combine room + AM/PM ("Den AM" / "Den PM"), so these are compared separately. */
const TOD = { am: "am", morning: "am", morn: "am", breakfast: "am", pm: "pm", afternoon: "aft", noon: "aft", lunch: "aft", evening: "eve", night: "eve", dinner: "eve", bedtime: "bed", bed_time: "bed" };
const rawWords = (n) => baseName(n).toLowerCase().replace(/(\d)(am|pm)\b/g, "$1 $2").replace(/\b([ap])\.m\.?/g, "$1m").replace(/[^a-z0-9 ]+/g, " ").split(/\s+/).filter(Boolean);
const timeTokens = (n) => new Set(rawWords(n).filter((w) => TOD[w]).map((w) => TOD[w]));
const coreTokens = (n) => tokens(rawWords(n).filter((w) => !TOD[w]).join(" "));
/**
 * Room display name, shown once. If the name equals or already contains the room type (whole word, any case), show the name only;
 * an empty name shows the type; otherwise the name is kept as is ("Bedroom 2", "Sam's room"). Used everywhere a room renders.
 */
function roomLabel(name, type) {
  const n = String(name || "").replace(/\s+/g, " ").trim(), t = String(type || "").replace(/\s+/g, " ").trim();
  if (!n) return t; if (!t) return ROOMS.reduce((x, r) => roomLabel(x, r), n);
  const esc = t.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  // collapse a doubled type ("Bedroom Bedroom" -> "Bedroom", "Bedroom Bedroom 2" -> "Bedroom 2")
  return n.replace(new RegExp("\\b(" + esc + ")(\\s+" + esc + "\\b)+", "gi"), "$1");
}
/** Chore label with its room, without repeating the room ("Bedroom" in room Bedroom -> "Bedroom"; "Make bed" -> "Make bed · Bedroom"). */
function choreLabel(c) {
  const n = roomLabel(baseName(c && c.name), ""), r = String((c && c.room) || "").trim();
  if (!r) return roomLabel(c && c.name, "");
  return new RegExp("\\b" + r.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\b", "i").test(n) ? roomLabel(n, r) : `${n} · ${r}`;
}
function findDuplicates(chores) {
  const live = (chores || []).map((c, i) => ({ c, i })).filter(({ c }) => !c.deleted && !c.paused), out = [];
  for (let x = 0; x < live.length; x++) for (let y = x + 1; y < live.length; y++) {
    const a = live[x].c, b = live[y].c, na = norm(a.name), nb = norm(b.name); if (!na || !nb) continue;
    const sameRoom = room(a) === room(b), sa = slotKeys(a), sharedSlot = [...slotKeys(b)].some((k) => sa.has(k)), sharedDay = (a.days || []).some((d) => (b.days || []).includes(d));
    const ta = timeTokens(a.name), tb = timeTokens(b.name);
    if (ta.size && tb.size && ![...ta].some((t) => tb.has(t))) continue; // AM vs PM etc.: different by design
    const ca = coreTokens(a.name).join(" "), cb = coreTokens(b.name).join(" ");
    let kind = null, why = "";
    if (na === nb && sameRoom && sharedSlot && sharedDay) { kind = "duplicate"; why = `same chore, same room${room(a) ? " (" + roomLabel(a.room, "") + ")" : ""} and same time of day`; }
    else if (na === nb && !sameRoom) { kind = "similar"; why = "same chore in another room"; }
    else if (na === nb && sharedSlot) { kind = "similar"; why = "same chore on other days"; }
    else if (na !== nb && sameRoom && ca && cb && (ca === cb || lev(ca, cb) <= 2 || jac(ca.split(" "), cb.split(" ")) >= 0.6)) { kind = "similar"; why = "very similar names in the same room"; } // time words removed before comparing
    if (kind) out.push({ kind, a: a.name, b: b.name, la: choreLabel(a), lb: choreLabel(b), ia: live[x].i, ib: live[y].i, why });
  }
  return out;
}
/** Name for a quick-pick that doesn't collide with an existing chore name. */
function uniqueName(chores, name, rm) {
  const taken = new Set((chores || []).map((c) => c.name.toLowerCase()));
  if (!taken.has(name.toLowerCase())) return name;
  const n2 = rm && new RegExp("\\b" + String(rm).toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\b", "i").test(name) ? `${name} (2)` : `${name} (${rm || "2"})`; if (!taken.has(n2.toLowerCase())) return n2;
  for (let i = 2; ; i++) if (!taken.has(`${name} (${i})`.toLowerCase())) return `${name} (${i})`;
}

/** Room chores: one check-off for a whole room, with an optional checklist guide (no money effect per item). */
const ROOM_CHECKLISTS = {
  Kitchen: ["Clear and wipe counters", "Sink and faucet", "Load or unload dishes", "Wipe table", "Sweep floor", "Take out trash if full"],
  Bedroom: ["Make bed", "Clothes in hamper or put away", "Clear desk and nightstand", "Pick up the floor", "Dishes and trash out"],
  Bathroom: ["Toilet", "Sink and counter", "Mirror", "Tub or shower", "Floor", "Empty trash"],
  "Living room": ["Pick up items and toys", "Fold blankets, fix pillows", "Dust surfaces", "Vacuum floor"],
  "Laundry room": ["Move washer to dryer", "Fold clean clothes", "Clean lint trap", "Wipe machines"],
  Outdoors: ["Pick up yard items", "Sweep porch or steps", "Water plants"],
  Pets: ["Food and water bowls", "Clean litter box or cage", "Sweep up pet hair"],
  Personal: ["Backpack packed", "Clothes for tomorrow out"],
  Anywhere: ["Pick up", "Wipe surfaces", "Floor"],
};
const ROOM_CHORE_ROOMS = ROOMS.filter((r) => r !== "Personal");
function roomChore(chores, room, customName) {
  const area = customName ? String(customName).trim().slice(0, 60) : room === "Anywhere" ? "room" : room.toLowerCase();
  const name = uniqueName(chores, `Clean ${customName ? area : area}`, room);
  return { name, room: ROOMS.includes(room) ? room : "Anywhere", days: [6], slots: [{ label: "Afternoon" }], paused: false, deleted: false, howTo: "", deadline: "", note: "",
    roomChore: true, checklist: [...(ROOM_CHECKLISTS[room] || ROOM_CHECKLISTS.Anywhere)] };
}

/** Daily board: indexes of chores due on a day (cell "N/A" = not scheduled that day). Groups render only from these. */
function dueIdx(cells) { return (cells || []).map((v, i) => (v === "N/A" ? -1 : i)).filter((i) => i >= 0); }

window.ChoreLib={ROOMS,CATALOG,findDuplicates,uniqueName,ROOM_CHECKLISTS,ROOM_CHORE_ROOMS,roomChore,norm,baseName,roomLabel,choreLabel,timeTokens,dueIdx};})();
