// Fictional sample data: the Rivera household (parent Alex, kids Sam and Jordan). Every name, email, PIN and amount here is made up.
import { pinHash } from "../src/api/kid.js";
export const HID = "rivera", NOW = "2026-12-09T17:30"; // frozen demo clock: Wednesday 5:30 PM
const T0 = "2026-11-15T00:00:00.000Z", FROM = "2026-11-15";
export const PEOPLE = { guardian: "alex@example.test", sam: "sam@example.test", jordan: "jordan@example.test" };
export const DEMO_PINS = { sam: "1111", jordan: "2222" }; // clearly fake
const base = (o) => ({ perMiss: 1, laundry: { enabled: false, dueDow: 3, dueTime: "23:59" }, payoutDow: 0, practiceWeeks: [], practicePayout: 0, talkFlag: { enabled: false, chore: "" },
  summaries: { nightly: "20:30", sunday: "18:00" }, exceptions: [], kiosk: { theme: "auto", dim: true, dimStart: 21, dimEnd: 6 }, season: { start: FROM, lastWeek: "2026-12-20" }, groups: [], lockAfterDays: 7, excusedReviewThreshold: 4, savingsPct: 0, ...o });
const ch = (name, days, slot, howTo, deadline) => ({ name, days, paused: false, deleted: false, slots: [{ label: slot }], howTo, deadline, note: "" });
const ALL = [0, 1, 2, 3, 4, 5, 6];
export const SETTINGS = {
  sam: base({ weekly: 12, deductionCap: 8, minPayout: 4, bonus: { enabled: true, amount: 3, requireComplete: true }, screen: { start: 2, max: 3, cutThreshold: 8, cutHours: 1, restoreOnPerfect: 1 },
    chores: [ch("Make bed", ALL, "Morning", "Sheets pulled up, pillow in place.", "by 8 AM"), ch("Feed the dog", ALL, "Evening", "Fill the bowl and refresh the water.", "by 6 PM"),
      ch("Dishes", [0, 1, 3, 5], "Evening", "Load the dishwasher and wipe the counter.", "after dinner"), ch("Trash and recycling", [2, 5], "Evening", "Bins out to the curb, new bags in.", "by 7 PM")] }),
  jordan: base({ weekly: 8, deductionCap: 6, minPayout: 3, bonus: { enabled: true, amount: 2, requireComplete: true }, screen: { start: 1, max: 2, cutThreshold: 6, cutHours: 1, restoreOnPerfect: 1 },
    chores: [ch("Make bed", ALL, "Morning", "Sheets pulled up, pillow in place.", "by 8 AM"), ch("Set the table", [0, 1, 2, 3, 4, 5], "Evening", "Plates, forks, cups for everyone.", "by 6 PM"),
      ch("Water the plants", [1, 4], "Morning", "Each pot until the saucer fills a little.", "by noon"), ch("Tidy the toy shelf", ALL, "Evening", "Everything back on its shelf.", "by 7 PM")] }),
};
const addDays = (iso, n) => { const d = new Date(iso + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
/** Hand-picked misses/excuses (day offset from FROM, chore) so the weekly math shows deductions, a bonus week and an excused day. */
const FAILS = { sam: ["3|Dishes", "9|Make bed", "10|Feed the dog", "16|Trash and recycling", "22|Dishes"], jordan: ["5|Tidy the toy shelf", "12|Set the table", "20|Make bed"] };
const EXCUSED = { sam: ["8|Dishes"], jordan: ["15|Water the plants"] };
const PENDING = { sam: ["Dishes"], jordan: [] };
export async function seed(DB, env) {
  const r = DB.raw, run = (sql, ...a) => r.prepare(sql).run(...a.map((v) => (v === undefined ? null : v)));
  run("INSERT INTO households (id,name,tz,kind,demo_owner,configured,example,demo_now,plan,created_at) VALUES (?,?,?,?,NULL,1,0,?,?,?)", HID, "Rivera household", "America/New_York", "live", NOW, "demo", T0);
  run("INSERT INTO users (id,email,display_name,created_at) VALUES ('u_alex',?,'Alex',?)", PEOPLE.guardian, T0);
  run("INSERT INTO memberships (household_id,user_id,guardian_id,display_name,role,position,created_at) VALUES (?, 'u_alex','g-alex','Alex','owner',0,?)", HID, T0);
  let pos = 0;
  for (const [cid, name] of [["sam", "Sam"], ["jordan", "Jordan"]]) {
    run("INSERT INTO children (household_id,id,display_name,position,archived_at,created_at) VALUES (?,?,?,?,NULL,?)", HID, cid, name, pos++, T0);
    const s = SETTINGS[cid];
    run("INSERT INTO settings_versions (household_id,child_id,effective_from,settings,created_at) VALUES (?,?,?,?,?)", HID, cid, FROM, JSON.stringify(s), T0);
    s.chores.forEach((c, i) => { run("INSERT INTO chores (household_id,child_id,effective_from,name,days,paused,deleted,how_to,deadline,note,position) VALUES (?,?,?,?,?,0,0,?,?,'',?)", HID, cid, FROM, c.name, JSON.stringify(c.days), c.howTo, c.deadline, i);
      run("INSERT INTO chore_slots (household_id,child_id,effective_from,chore,label,time) VALUES (?,?,?,?,?,'')", HID, cid, FROM, c.name, c.slots[0].label); });
    // check-off history, Nov 15 .. Dec 8 (Dec 9 = today: only Make bed is done; one chore waits for review)
    for (let off = 0; off <= 23; off++) { const date = addDays(FROM, off), dow = new Date(date + "T12:00:00Z").getUTCDay();
      for (const c of s.chores) { if (!c.days.includes(dow)) continue;
        const key = off + "|" + c.name; let status = "Pass", comment = "";
        if (FAILS[cid].includes(key)) { status = "Fail"; comment = "EXAMPLE note: not finished by the deadline"; }
        if (EXCUSED[cid].includes(key)) { status = "Excused"; comment = "EXAMPLE: family trip"; }
        run("INSERT INTO marks (household_id,child_id,date,chore,status,by_name,by_email,comment,ts,source) VALUES (?,?,?,?,?,?,NULL,?,?,'demo')", HID, cid, date, c.name, status, "Alex (example)", comment, date + "T20:10:00-05:00"); } }
    run("INSERT INTO marks (household_id,child_id,date,chore,status,by_name,by_email,comment,ts,source) VALUES (?,?,'2026-12-09','Make bed','Pass','Alex (example)',NULL,'','2026-12-09T07:50:00-05:00','demo')", HID, cid);
    for (const c of PENDING[cid]) run("INSERT INTO marks (household_id,child_id,date,chore,status,by_name,by_email,comment,ts,source) VALUES (?,?,'2026-12-09',?,'Pending',?,NULL,'','2026-12-09T17:20:00-05:00','demo')", HID, cid, c, cid[0].toUpperCase() + cid.slice(1));
    run("INSERT INTO child_logins (email,household_id,child_id,created_by,created_at) VALUES (?,?,?,?,?)", PEOPLE[cid], HID, cid, PEOPLE.guardian, T0);
    const h = await pinHash(env, DEMO_PINS[cid]);
    run("INSERT INTO child_pins (household_id,child_id,salt,hash,iterations,session_version,fails,lockouts,locked_until,updated_by,updated_at) VALUES (?,?,?,?,?,1,0,0,NULL,?,?)", HID, cid, h.salt, h.hash, h.iterations, PEOPLE.guardian, T0);
  }
}
