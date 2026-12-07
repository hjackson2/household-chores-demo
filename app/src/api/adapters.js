// Data layer. Both adapters expose: readLog() -> [{date,group,status,by,comment,ts}], appendLog(entry)
export class FixtureAdapter {
  // Runs now: base snapshot exported from the TEST sheet + a KV overlay for preview writes.
  constructor(snapshot, kv) { this.snap = snapshot; this.kv = kv; this.name = "fixture"; }
  async readLog() {
    const extra = this.kv ? JSON.parse((await this.kv.get("overlay-log")) || "[]") : [];
    return [...this.snap.log, ...extra];
  }
  async appendLog(e) {
    if (!this.kv) throw new Error("no KV bound");
    const extra = JSON.parse((await this.kv.get("overlay-log")) || "[]");
    extra.push(e); await this.kv.put("overlay-log", JSON.stringify(extra.slice(-2000)));
  }
  demoNow() { return this.snap.demoNow || null; }
}

// Used at cutover. Needs secrets GOOGLE_SA_EMAIL + GOOGLE_SA_KEY (PKCS#8 PEM) and var SHEET_ID.
export class SheetsAdapter {
  constructor(env) { this.env = env; this.name = "sheets"; this._tok = null; }
  async token() {
    if (this._tok && this._tok.exp > Date.now() + 60000) return this._tok.v;
    const now = Math.floor(Date.now() / 1000);
    const b64u = (s) => btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    const head = b64u(JSON.stringify({ alg: "RS256", typ: "JWT" }));
    const claim = b64u(JSON.stringify({ iss: this.env.GOOGLE_SA_EMAIL, scope: "https://www.googleapis.com/auth/spreadsheets",
      aud: "https://oauth2.googleapis.com/token", iat: now, exp: now + 3600 }));
    const pem = this.env.GOOGLE_SA_KEY.replace(/-----[^-]+-----|\s/g, "");
    const der = Uint8Array.from(atob(pem), (c) => c.charCodeAt(0));
    const key = await crypto.subtle.importKey("pkcs8", der, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
    const sig = new Uint8Array(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(head + "." + claim)));
    const jwt = head + "." + claim + "." + b64u(String.fromCharCode(...sig));
    const r = await fetch("https://oauth2.googleapis.com/token", { method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: "grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer&assertion=" + jwt });
    if (!r.ok) throw new Error("google token " + r.status);
    const j = await r.json(); this._tok = { v: j.access_token, exp: Date.now() + j.expires_in * 1000 }; return j.access_token;
  }
  url(p) { return `https://sheets.googleapis.com/v4/spreadsheets/${this.env.SHEET_ID}/values/${p}`; }
  async readLog() {
    const r = await fetch(this.url(encodeURIComponent("Log!A2:F")), { headers: { authorization: "Bearer " + (await this.token()) } });
    if (!r.ok) throw new Error("sheets read " + r.status);
    return ((await r.json()).values || []).map(([date, group, status, by, comment, ts]) => ({ date, group, status, by, comment: comment || "", ts }));
  }
  async appendLog(e) {
    // Writes the Log row; the Daily/Weekly tabs are updated by sheet formulas or a follow-up write (see CUTOVER).
    const r = await fetch(this.url(encodeURIComponent("Log!A:F") + ":append?valueInputOption=RAW&insertDataOption=INSERT_ROWS"), {
      method: "POST", headers: { authorization: "Bearer " + (await this.token()), "content-type": "application/json" },
      body: JSON.stringify({ values: [[e.date, e.group, e.status, e.by, e.comment, e.ts]] }) });
    if (!r.ok) throw new Error("sheets append " + r.status);
  }
  demoNow() { return null; }
}
