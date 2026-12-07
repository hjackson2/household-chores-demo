// Built-in Web Push (RFC 8030) with VAPID (RFC 8292) and aes128gcm payload encryption (RFC 8291), WebCrypto only. No SDKs.
const te = new TextEncoder();
export const b64u = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
export const unb64u = (s) => { s = String(s).replace(/-/g, "+").replace(/_/g, "/"); const b = atob(s + "===".slice((s.length + 3) % 4)); return Uint8Array.from(b, (c) => c.charCodeAt(0)); };
const cat = (...a) => { const o = new Uint8Array(a.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of a) { o.set(x, i); i += x.length; } return o; };
const hkdf = async (salt, ikm, info, bits) => new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info },
  await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]), bits));

/** Push services we will talk to (SSRF guard): the browser vendors' push endpoints only. */
export function pushEndpointOk(u) {
  try { const x = new URL(u); if (x.protocol !== "https:") return false;
    return /^(fcm\.googleapis\.com|android\.googleapis\.com|updates\.push\.services\.mozilla\.com|[a-z0-9.-]+\.push\.apple\.com|[a-z0-9.-]+\.notify\.windows\.com)$/.test(x.hostname);
  } catch { return false; }
}

/** RFC 8291 aes128gcm body for one subscription. */
export async function encryptPayload(sub, plaintext, { salt = crypto.getRandomValues(new Uint8Array(16)), rs = 4096 } = {}) {
  const uaPub = unb64u(sub.p256dh), auth = unb64u(sub.auth);
  if (uaPub.length !== 65 || auth.length !== 16) throw new Error("bad subscription keys");
  const as = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  const asPub = new Uint8Array(await crypto.subtle.exportKey("raw", as.publicKey));
  const ua = await crypto.subtle.importKey("raw", uaPub, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: ua }, as.privateKey, 256));
  const ikm = await hkdf(auth, shared, cat(te.encode("WebPush: info\0"), uaPub, asPub), 256);
  const cek = await hkdf(salt, ikm, te.encode("Content-Encoding: aes128gcm\0"), 128);
  const nonce = await hkdf(salt, ikm, te.encode("Content-Encoding: nonce\0"), 96);
  const key = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["encrypt"]);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, key, cat(te.encode(plaintext), new Uint8Array([2]))));
  const hdr = new Uint8Array(21); hdr.set(salt, 0); new DataView(hdr.buffer).setUint32(16, rs); hdr[20] = 65;
  return cat(hdr, asPub, ct);
}

/** VAPID Authorization header value. privJwk = the Worker secret (JSON JWK); pub = raw public key, base64url. */
let keyCache = null;
export async function vapidAuth(endpoint, privJwk, pub, sub = "https://example.invalid") {
  if (!keyCache || keyCache.jwk !== privJwk) keyCache = { jwk: privJwk, key: await crypto.subtle.importKey("jwk", JSON.parse(privJwk), { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]) };
  const h = b64u(te.encode(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const c = b64u(te.encode(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub })));
  const sig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, keyCache.key, te.encode(h + "." + c));
  return `vapid t=${h}.${c}.${b64u(sig)}, k=${pub}`;
}

/** Send one push. Returns {ok, status, gone}. env.__fetch lets tests capture requests (never set in deploy). */
export async function sendPush(env, sub, payload) {
  if (!env.VAPID_PRIVATE_JWK || !env.VAPID_PUBLIC) return { ok: false, status: 0, error: "push not configured" };
  if (!pushEndpointOk(sub.endpoint)) return { ok: false, status: 0, error: "endpoint not allowed" };
  const body = await encryptPayload(sub, JSON.stringify(payload));
  const f = env.__fetch || fetch;
  const r = await f(sub.endpoint, { method: "POST", body, headers: { Authorization: await vapidAuth(sub.endpoint, env.VAPID_PRIVATE_JWK, env.VAPID_PUBLIC),
    "Content-Encoding": "aes128gcm", "Content-Type": "application/octet-stream", TTL: "3600", Urgency: "high" } });
  return { ok: r.status >= 200 && r.status < 300, status: r.status, gone: r.status === 404 || r.status === 410 };
}
