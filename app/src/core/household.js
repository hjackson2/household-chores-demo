// Household core (pure, platform-neutral): guardians + children validation. Stored only; sign-in access is decided elsewhere.
/** Legacy ids of the first household (sheets cutover path + legacy KV key cleanup only). Demo profile data lives in demo/seed.mjs. */
export const LEGACY = { id: "rivera", child: { id: "sam" } };
const str = (v, max, what) => { v = String(v ?? "").trim(); if (!v || v.length > max) throw new Error(what); return v; };
const slug = (n) => n.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 20) || "child";
/** Validate a household from the client. `prev` supplies server-only fields (legacy flag, archived list). */
export function validateHousehold(x, prev) {
  x = x || {}; prev = prev || { children: [], archived: [] };
  const name = str(x.name, 60, "Household name is required (max 60 characters)");
  const gs = x.guardians || []; if (!Array.isArray(gs) || gs.length < 1 || gs.length > 10) throw new Error("Add 1 to 10 guardians");
  const seenE = new Map();
  const guardians = gs.map((g, i) => {
    const email = String(g.email || "").trim().toLowerCase();
    if (!/^[^\s@]{1,64}@[^\s@]{1,190}\.[a-z]{2,}$/.test(email)) throw new Error(`Guardian ${i + 1}: enter a valid email`);
    if (seenE.has(email)) throw new Error(`Guardian ${i + 1}: ${email} is already on the guardian list (Guardian ${seenE.get(email) + 1}). Each guardian needs a different email.`); seenE.set(email, i);
    if (!["parent", "view"].includes(g.role)) throw new Error(`Guardian ${i + 1}: role must be Guardian or View-only`);
    return { id: /^g-[a-z0-9-]{1,24}$/.test(g.id || "") ? g.id : "g-" + crypto.randomUUID().slice(0, 8), name: (() => { const n = str(g.name, 40, `Guardian ${i + 1}: name is required`); if (/\d{3,}/.test(n)) throw new Error(`Guardian ${i + 1}: no phone numbers, just a name`); return n; })(), email, role: g.role };
  });
  const cs = x.children || []; if (!Array.isArray(cs) || cs.length < 1 || cs.length > 8) throw new Error("Add 1 to 8 children");
  const known = new Map([...(prev.children || []), ...(prev.archived || [])].map((c) => [c.id, c])), used = new Set();
  const children = cs.map((c, i) => {
    const nm = str(c.name, 20, `Child ${i + 1}: a nickname is required (20 characters max)`);
    if (/@|https?:|www\.|\d{3,}/i.test(nm)) throw new Error(`Child ${i + 1}: use a nickname or initial only, no email, phone number or link`);
    let id = known.has(c.id) ? c.id : slug(nm); if (!known.has(c.id)) { let n = 2; const b = id; while (used.has(id) || known.has(id)) id = `${b}-${n++}`; }
    if (used.has(id)) throw new Error(`Child ${i + 1}: listed twice`); used.add(id);
    return { id, name: nm, ...(known.get(id)?.legacy ? { legacy: true } : {}) };
  });
  const removed = [...(prev.children || [])].filter((c) => !used.has(c.id));
  const archived = [...(prev.archived || []).filter((c) => !used.has(c.id)), ...removed];
  return { household: { name, guardians, children, archived }, removed };
}
/** 'active' if this guardian can already sign in with the right role (roleOf = deploy-time access lists); otherwise 'pending'. */
export function accessStatus(g, roleOf) { const r = roleOf(g.email); return (g.role === "parent" ? r === "writer" : !!r) ? "active" : "pending"; }
