// Signed-in people on this server. People sign in with their Voice to Tick account (Vaani has no passwords of its
// own); this file keeps who they are, which figures the admin lets them see, and their sign-ins.
// A sign-in is a long random ticket that only the person's app holds; this server keeps only its fingerprint, plus
// the person's Voice to Tick token sealed with a key that never leaves the server. Nothing secret goes to the app.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

export function accounts(STATE) {
  const PEOPLE = path.join(STATE, "people.json"), SIGNINS = path.join(STATE, "signins.json"), SECRET = path.join(STATE, ".secret");
  let key = process.env.SIGNIN_SECRET ? crypto.createHash("sha256").update(process.env.SIGNIN_SECRET).digest() : null;
  if (!key) {
    try { key = Buffer.from(fs.readFileSync(SECRET, "utf8").trim(), "hex"); } catch {}
    if (!key || key.length !== 32) { key = crypto.randomBytes(32); fs.writeFileSync(SECRET, key.toString("hex"), { mode: 0o600 }); }
  }
  const read = (f) => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch { return {}; } };
  const write = (f, o) => { fs.writeFileSync(f + ".tmp", JSON.stringify(o, null, 1), { mode: 0o600 }); fs.renameSync(f + ".tmp", f); };
  const seal = (s) => {
    const iv = crypto.randomBytes(12), c = crypto.createCipheriv("aes-256-gcm", key, iv);
    const e = Buffer.concat([c.update(String(s), "utf8"), c.final()]);
    return Buffer.concat([iv, c.getAuthTag(), e]).toString("base64");
  };
  const unseal = (b) => {
    const x = Buffer.from(b, "base64"), d = crypto.createDecipheriv("aes-256-gcm", key, x.subarray(0, 12));
    d.setAuthTag(x.subarray(12, 28));
    return Buffer.concat([d.update(x.subarray(28)), d.final()]).toString("utf8");
  };
  const fp = (t) => crypto.createHash("sha256").update(String(t)).digest("hex");
  const norm = (e) => String(e || "").trim().toLowerCase();

  return {
    people: () => read(PEOPLE),
    person: (email) => read(PEOPLE)[norm(email)] || null,
    /** Adds or updates a person. A new person sees no figures until the admin picks their view. */
    update(email, data) {
      const p = read(PEOPLE), e = norm(email);
      p[e] = { firstSeen: new Date().toISOString(), view: null, off: false, ...(p[e] || {}), ...data };
      write(PEOPLE, p); return p[e];
    },
    /** A new sign-in for this person; returns the ticket for their app. */
    start(email, vttToken, days = 30) {
      const ticket = crypto.randomBytes(32).toString("base64url"), s = read(SIGNINS), now = Date.now();
      for (const [h, v] of Object.entries(s)) if (v.expires < now) delete s[h];
      s[fp(ticket)] = { email: norm(email), vtt: seal(vttToken), created: now, expires: now + days * 86400000 };
      write(SIGNINS, s); return { ticket, expires: now + days * 86400000 };
    },
    /** The sign-in behind a ticket, or null if it is unknown, expired or switched off. */
    check(ticket) {
      if (!ticket) return null;
      const s = read(SIGNINS)[fp(ticket)];
      if (!s || s.expires < Date.now()) return null;
      const who = read(PEOPLE)[s.email];
      if (!who || who.off) return null;
      try { return { email: s.email, vtt: unseal(s.vtt), expires: s.expires, person: who }; } catch { return null; }
    },
    /** Ends one sign-in; returns its Voice to Tick token so that can be signed out too. */
    end(ticket) {
      const s = read(SIGNINS), h = fp(ticket), v = s[h];
      if (!v) return null;
      delete s[h]; write(SIGNINS, s);
      try { return unseal(v.vtt); } catch { return null; }
    },
    /** Ends every sign-in of one person (switched off by the admin); returns their Voice to Tick tokens. */
    endAll(email) {
      const s = read(SIGNINS), e = norm(email), out = [];
      for (const [h, v] of Object.entries(s)) if (v.email === e) { try { out.push(unseal(v.vtt)); } catch {} delete s[h]; }
      write(SIGNINS, s); return out;
    },
    signedIn(email) { const e = norm(email), now = Date.now(); return Object.values(read(SIGNINS)).filter((v) => v.email === e && v.expires > now).length; },
  };
}
