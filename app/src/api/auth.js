// Cloudflare Access JWT verification + server-side roles.
let certCache = { at: 0, keys: [] };
const b64uDec = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4)), (c) => c.charCodeAt(0));
export async function verifyAccess(req, env) {
  try { return await verifyInner(req, env); } catch { return null; } // fail closed on any malformed token
}
async function verifyInner(req, env) {
  const jwt = req.headers.get("cf-access-jwt-assertion");
  if (!jwt || !env.ACCESS_TEAM || !env.ACCESS_AUD) return null;
  const [h, p, s] = jwt.split("."); if (!s) return null;
  const head = JSON.parse(new TextDecoder().decode(b64uDec(h)));
  if (Date.now() - certCache.at > 3600000 || !certCache.keys.find((k) => k.kid === head.kid)) {
    const r = await fetch(`https://${env.ACCESS_TEAM}/cdn-cgi/access/certs`); certCache = { at: Date.now(), keys: (await r.json()).keys };
  }
  const jwk = certCache.keys.find((k) => k.kid === head.kid); if (!jwk) return null;
  const key = await crypto.subtle.importKey("jwk", jwk, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
  const ok = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, b64uDec(s), new TextEncoder().encode(h + "." + p));
  if (!ok) return null;
  const c = JSON.parse(new TextDecoder().decode(b64uDec(p)));
  const aud = Array.isArray(c.aud) ? c.aud : [c.aud];
  if (!aud.includes(env.ACCESS_AUD) || c.exp * 1000 < Date.now() || c.iss !== `https://${env.ACCESS_TEAM}`) return null;
  return String(c.email || "").toLowerCase() || null;
}
const list = (s) => String(s || "").toLowerCase().split(",").map((x) => x.trim()).filter(Boolean);
export function roleFor(email, env) {
  if (!email) return null;
  if (list(env.WRITERS).includes(email)) return "writer";
  if (list(env.READERS).includes(email)) return "reader";
  if (list(env.CHILD_LOGINS).includes(email)) return "child"; // child sign-in: own board + check off own chores; no settings/money/admin

  return null;
}
