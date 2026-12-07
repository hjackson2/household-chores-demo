// D1 data layer. Every query is scoped by household_id (tenant isolation). Rules stay in src/core.
const now = () => new Date().toISOString();
const J = (s, d) => { try { return s == null ? d : JSON.parse(s); } catch { return d; } };
const ROLE = { parent: "guardian", view: "viewer" }, UIROLE = { owner: "parent", guardian: "parent", viewer: "view" };
const rid = (n = 12) => [...crypto.getRandomValues(new Uint8Array(n))].map((b) => b.toString(16).padStart(2, "0")).join("");
async function sha256(s) { return [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)))].map((b) => b.toString(16).padStart(2, "0")).join(""); }

export class Store {
  constructor(db) { this.db = db; }
  q(sql, ...a) { return this.db.prepare(sql).bind(...a); }
  async all(sql, ...a) { return (await this.q(sql, ...a).all()).results || []; }
  async first(sql, ...a) { return (await this.q(sql, ...a).first()) || null; }
  async run(sql, ...a) { return this.q(sql, ...a).run(); }

  /** Households this email belongs to (live ones), owner first. */
  async householdsFor(email) {
    return this.all(`SELECT h.id, h.name, m.role FROM memberships m JOIN users u ON u.id=m.user_id JOIN households h ON h.id=m.household_id
      WHERE u.email=? AND h.kind='live' ORDER BY CASE m.role WHEN 'owner' THEN 0 WHEN 'guardian' THEN 1 ELSE 2 END, h.created_at`, email);
  }
  /** Child sign-in link (child_logins): the one household + child this email belongs to, or null. */
  async childLoginFor(email) {
    try { return await this.first(`SELECT c.household_id hid, c.child_id cid, h.name FROM child_logins c JOIN households h ON h.id=c.household_id JOIN children k ON k.household_id=c.household_id AND k.id=c.child_id
      WHERE c.email=? AND h.kind='live' AND k.archived_at IS NULL`, email); } catch { return null; } // table missing -> no link (fail closed)
  }
  async demoHousehold(email) { return this.first(`SELECT * FROM households WHERE kind='demo' AND demo_owner=?`, email); }
  async household(id) { return id ? this.first(`SELECT * FROM households WHERE id=?`, id) : null; }
  async roleIn(hid, email) { const r = await this.first(`SELECT m.role FROM memberships m JOIN users u ON u.id=m.user_id WHERE m.household_id=? AND u.email=?`, hid, email); return r && r.role; }

  /** Household view used by the API (same shape as the old KV 'household-v1'). */
  async loadHousehold(hid) {
    const h = await this.household(hid); if (!h) return null;
    const gs = await this.all(`SELECT m.guardian_id id, m.display_name name, u.email, m.role FROM memberships m JOIN users u ON u.id=m.user_id WHERE m.household_id=? ORDER BY m.position`, hid);
    const cs = await this.all(`SELECT id, display_name name, archived_at FROM children WHERE household_id=? ORDER BY position, created_at`, hid);
    return { id: h.id, name: h.name, kind: h.kind, configured: !!h.configured, example: !!h.example, demoNow: h.demo_now || null,
      guardians: gs.map((g) => ({ id: g.id, name: g.name, email: g.email, role: UIROLE[g.role], owner: g.role === "owner" })),
      children: cs.filter((c) => !c.archived_at).map((c) => ({ id: c.id, name: c.name })), archived: cs.filter((c) => c.archived_at).map((c) => ({ id: c.id, name: c.name })) };
  }
  async createHousehold({ id, name, kind = "live", demoOwner = null, example = 0, demoNow = null, configured = 1 }) {
    id = id || "h_" + rid(8);
    await this.run(`INSERT INTO households (id,name,kind,demo_owner,configured,example,demo_now,created_at) VALUES (?,?,?,?,?,?,?,?)`, id, name, kind, demoOwner, configured, example, demoNow, now());
    return id;
  }
  async userId(email, name) {
    const u = await this.first(`SELECT id FROM users WHERE email=?`, email); if (u) return u.id;
    const id = "u_" + rid(8); await this.run(`INSERT INTO users (id,email,display_name,created_at) VALUES (?,?,?,?)`, id, email, name || null, now()); return id;
  }
  /** Save validated household {name, guardians, children, archived}. The acting guardian keeps 'owner'. Stores invites as data only (never sent). */
  async saveHousehold(hid, h, me) {
    const before = await this.loadHousehold(hid);
    const ownerEmails = new Set((before ? before.guardians.filter((g) => g.owner) : []).map((g) => g.email));
    if (!ownerEmails.size) ownerEmails.add(me.email);
    const st = [this.q(`UPDATE households SET name=?, configured=1 WHERE id=?`, h.name, hid)];
    const keep = [];
    for (const [i, g] of h.guardians.entries()) {
      const uid = await this.userId(g.email, g.name); keep.push(uid);
      const role = ownerEmails.has(g.email) && g.role === "parent" ? "owner" : ROLE[g.role];
      st.push(this.q(`INSERT INTO memberships (household_id,user_id,guardian_id,display_name,role,position,created_at) VALUES (?,?,?,?,?,?,?)
        ON CONFLICT(household_id,user_id) DO UPDATE SET guardian_id=excluded.guardian_id, display_name=excluded.display_name, role=excluded.role, position=excluded.position`,
        hid, uid, g.id, g.name, role, i, now()));
      if (!before || !before.guardians.some((x) => x.email === g.email))
        st.push(this.q(`INSERT INTO invites (id,household_id,email,role,token_hash,expires_at,created_by,status,created_at) VALUES (?,?,?,?,?,?,?,'stored',?)`,
          "i_" + rid(8), hid, g.email, ROLE[g.role], await sha256(rid(32)), new Date(Date.now() + 7 * 864e5).toISOString(), me.email, now()));
    }
    st.push(this.q(`DELETE FROM memberships WHERE household_id=? AND user_id NOT IN (${keep.map(() => "?").join(",")})`, hid, ...keep));
    for (const [i, c] of h.children.entries())
      st.push(this.q(`INSERT INTO children (household_id,id,display_name,position,archived_at,created_at) VALUES (?,?,?,?,NULL,?)
        ON CONFLICT(household_id,id) DO UPDATE SET display_name=excluded.display_name, position=excluded.position, archived_at=NULL`, hid, c.id, c.name, i, now()));
    for (const c of h.archived || []) st.push(this.q(`UPDATE children SET archived_at=COALESCE(archived_at,?) WHERE household_id=? AND id=?`, now(), hid, c.id));
    await this.db.batch(st);
  }
  async audit(hid, kind, me, payload, childId = null) {
    await this.run(`INSERT INTO audit_log (household_id,child_id,kind,actor,actor_email,ts,payload) VALUES (?,?,?,?,?,?,?)`, hid, childId, kind, me.name, me.email || "", now(), JSON.stringify(payload));
  }
  async auditList(hid, kind, childId = null, limit = 500) {
    const rows = childId == null ? await this.all(`SELECT * FROM audit_log WHERE household_id=? AND kind=? ORDER BY id DESC LIMIT ?`, hid, kind, limit)
      : await this.all(`SELECT * FROM audit_log WHERE household_id=? AND kind=? AND child_id=? ORDER BY id DESC LIMIT ?`, hid, kind, childId, limit);
    return rows.reverse().map((r) => ({ by: r.actor, email: r.actor_email, ts: r.ts, ...J(r.payload, {}) }));
  }
  child(hid, cid) { return new ChildStore(this, hid, cid); }
  /** Delete one child's data (settings, marks, photos meta, weeks, settings audit). */
  async deleteChild(hid, cid) {
    await this.db.batch(["settings_versions", "chores", "chore_slots", "chore_groups", "marks", "weeks", "photos", "payouts", "child_pins"].map((t) => this.q(`DELETE FROM ${t} WHERE household_id=? AND child_id=?`, hid, cid))
      .concat([this.q(`DELETE FROM audit_log WHERE household_id=? AND child_id=? AND kind='settings'`, hid, cid), this.q(`DELETE FROM children WHERE household_id=? AND id=?`, hid, cid)]));
  }
  /** 'Start setup over': clears children/guardians-but-owner/settings; keeps archives + reset audit. */
  async clearHousehold(hid, keepEmail) {
    const kids = await this.all(`SELECT id FROM children WHERE household_id=?`, hid);
    for (const k of kids) await this.deleteChild(hid, k.id);
    await this.db.batch([this.q(`DELETE FROM audit_log WHERE household_id=? AND kind IN ('settings','household')`, hid),
      this.q(`DELETE FROM memberships WHERE household_id=? AND user_id NOT IN (SELECT id FROM users WHERE email=?)`, hid, keepEmail),
      this.q(`UPDATE memberships SET role='owner' WHERE household_id=?`, hid),
      this.q(`DELETE FROM invites WHERE household_id=?`, hid),
      this.q(`UPDATE households SET configured=0, example=0 WHERE id=?`, hid)]);
  }
  async deleteHousehold(hid) {
    await this.db.batch(["settings_versions", "chores", "chore_slots", "chore_groups", "marks", "weeks", "photos", "payouts", "audit_log", "archives", "invites", "memberships", "child_logins", "child_pins", "children"]
      .map((t) => this.q(`DELETE FROM ${t} WHERE household_id=?`, hid)).concat([this.q(`DELETE FROM households WHERE id=?`, hid)]));
  }
  async archives(hid) { return (await this.all(`SELECT id, taken_at, by_name, name, children FROM archives WHERE household_id=? ORDER BY taken_at DESC`, hid)).map((a) => ({ id: a.id, takenAt: a.taken_at, by: a.by_name, name: a.name, children: J(a.children, []) })); }
  async archive(hid, id) { const a = await this.first(`SELECT snapshot FROM archives WHERE household_id=? AND id=?`, hid, id); return a ? J(a.snapshot, null) : null; }
  async putArchive(hid, a) { await this.run(`INSERT INTO archives (id,household_id,taken_at,by_name,name,children,snapshot) VALUES (?,?,?,?,?,?,?)`, a.id, hid, a.takenAt, a.by, a.household ? a.household.name : "", JSON.stringify(a.children.map((c) => c.name)), JSON.stringify(a)); }
}

export class ChildStore {
  constructor(s, hid, cid) { this.s = s; this.hid = hid; this.cid = cid; }
  async timeline() { return (await this.s.all(`SELECT effective_from, settings FROM settings_versions WHERE household_id=? AND child_id=? ORDER BY effective_from`, this.hid, this.cid)).map((r) => ({ effectiveFrom: r.effective_from, settings: J(r.settings, null) })); }
  /** Replace the whole timeline (+ projection tables). */
  async saveTimeline(t) {
    const { hid, cid } = this, s = this.s, st = ["settings_versions", "chores", "chore_slots", "chore_groups"].map((x) => s.q(`DELETE FROM ${x} WHERE household_id=? AND child_id=?`, hid, cid));
    for (const v of t) {
      st.push(s.q(`INSERT INTO settings_versions (household_id,child_id,effective_from,settings,created_at) VALUES (?,?,?,?,?)`, hid, cid, v.effectiveFrom, JSON.stringify(v.settings), now()));
      v.settings.chores.forEach((c, i) => {
        st.push(s.q(`INSERT INTO chores (household_id,child_id,effective_from,name,days,paused,deleted,how_to,deadline,note,position) VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
          hid, cid, v.effectiveFrom, c.name, JSON.stringify(c.days), c.paused ? 1 : 0, c.deleted ? 1 : 0, c.howTo || "", c.deadline || "", c.note || "", i));
        for (const sl of c.slots || []) st.push(s.q(`INSERT OR IGNORE INTO chore_slots (household_id,child_id,effective_from,chore,label,time) VALUES (?,?,?,?,?,?)`, hid, cid, v.effectiveFrom, c.name, sl.label, sl.time || ""));
      });
      for (const g of v.settings.groups || []) st.push(s.q(`INSERT INTO chore_groups (household_id,child_id,effective_from,name,mode,chores) VALUES (?,?,?,?,?,?)`, hid, cid, v.effectiveFrom, g.name, g.mode, JSON.stringify(g.chores)));
    }
    await s.db.batch(st);
  }
  async hasSettings() { return !!(await this.s.first(`SELECT 1 x FROM settings_versions WHERE household_id=? AND child_id=? LIMIT 1`, this.hid, this.cid)); }
  async readLog() {
    return (await this.s.all(`SELECT date, chore, status, by_name, comment, ts, op_id, queued_at, photo_id FROM marks WHERE household_id=? AND child_id=? ORDER BY seq`, this.hid, this.cid))
      .map((r) => ({ date: r.date, group: r.chore, status: r.status, by: r.by_name, comment: r.comment, ts: r.ts, ...(r.op_id ? { clientId: r.op_id } : {}), ...(r.queued_at ? { queuedAt: r.queued_at } : {}), ...(r.photo_id ? { photoId: r.photo_id } : {}) }));
  }
  async findOp(op) { const r = await this.s.first(`SELECT date, chore, status, by_name, comment, ts, op_id FROM marks WHERE household_id=? AND child_id=? AND op_id=?`, this.hid, this.cid, op); return r && { date: r.date, group: r.chore, status: r.status, by: r.by_name, comment: r.comment, ts: r.ts, clientId: r.op_id }; }
  async appendLog(e, email = null, source = "app") {
    await this.s.run(`INSERT INTO marks (household_id,child_id,date,chore,status,by_name,by_email,comment,ts,op_id,queued_at,photo_id,source) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      this.hid, this.cid, e.date, e.group, e.status, e.by, email, e.comment || "", e.ts, e.clientId || null, e.queuedAt || null, e.photoId || null, source);
  }
  async saveWeeks(weeks) {
    const t = now(); await this.s.db.batch([this.s.q(`DELETE FROM weeks WHERE household_id=? AND child_id=?`, this.hid, this.cid),
      ...weeks.map((w) => this.s.q(`INSERT INTO weeks (household_id,child_id,week_start,misses,deduction,bonus,payout,screen_next,practice,complete,computed_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
        this.hid, this.cid, w.start, w.misses, w.deduction, w.bonus, w.payout, w.screenNext, w.practice ? 1 : 0, w.complete ? 1 : 0, t))]);
  }
}

// ---- Release 1: full reset with a server-side snapshot (undo) ----
export const HH_TABLES = ["households", "memberships", "invites", "children", "child_logins", "child_pins", "settings_versions", "chores", "chore_slots", "chore_groups", "marks", "weeks", "payouts", "photos", "audit_log", "archives"];
/** Raw rows of every household-scoped table (+ referenced users). Enough to put the household back exactly. */
export async function dumpHousehold(store, hid) {
  const out = { users: await store.all(`SELECT u.* FROM users u JOIN memberships m ON m.user_id=u.id WHERE m.household_id=?`, hid) };
  for (const t of HH_TABLES) out[t] = await store.all(`SELECT * FROM ${t} WHERE ${t === "households" ? "id" : "household_id"}=?`, hid);
  return out;
}
/** Re-insert a dump (parents first so foreign keys hold). */
export async function restoreDump(store, d) {
  const st = [];
  const ins = (t, r, verb = "INSERT OR REPLACE") => { const k = Object.keys(r); st.push(store.q(`${verb} INTO ${t} (${k.join(",")}) VALUES (${k.map(() => "?").join(",")})`, ...k.map((x) => r[x]))); };
  for (const u of d.users || []) ins("users", u, "INSERT OR IGNORE");
  for (const t of HH_TABLES) for (const r of d[t] || []) ins(t, r);
  if (st.length) await store.db.batch(st);
  return st.length;
}
