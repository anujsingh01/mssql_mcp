const $ = (id) => document.getElementById(id);
let pw = "", state = null;
async function call(action, extra = {}) {
  const r = await fetch("/api/admin", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ password: pw, action, ...extra }) });
  const j = await r.json(); if (!r.ok) throw new Error(j.error || "Something went wrong."); return j;
}
function draw(j) {
  state = j;
  $("stats").textContent = `${j.live} visitor${j.live === 1 ? "" : "s"} talking now · ${j.today} session${j.today === 1 ? "" : "s"} started today · demo ${j.paused ? "paused" : "running"}`;
  $("pause").textContent = j.paused ? "Resume the demo" : "Pause the demo";
  const v = j.voice || {};
  $("voicestate").textContent = v.on ? (v.saved ? `On: visitors hear Vaani's own voice and the desktop app can hear them. Key saved ${new Date(v.saved).toLocaleString()}.` : "On: visitors hear Vaani's own voice (key set in the server settings).")
    : "Off: visitors hear the browser's voice. Paste an ElevenLabs key to turn on Vaani's own voice.";
  const ai = j.ai || {};
  $("aistate").textContent = ai.on ? (ai.saved ? `On: Vaani answers with this server's key. Key saved ${new Date(ai.saved).toLocaleString()}.` : "On: Vaani answers with the key in the server settings.")
    : "Off: Vaani can't answer questions. Paste the AI service key to turn her on.";
  $("aisave").textContent = ai.on ? "Replace key" : "Save key";
  $("aioff").hidden = !ai.saved;
  $("voicesave").textContent = v.on ? "Replace key" : "Save key";
  $("voiceoff").hidden = !v.saved;
  drawPeople(j);
  const box = $("list"); box.textContent = "";
  for (const c of j.codes) {
    const row = document.createElement("div"); row.className = "answer"; row.style.padding = "10px 14px"; row.style.marginBottom = "8px";
    const link = `${location.origin}/?code=${encodeURIComponent(c.code)}`;
    const top = document.createElement("div"); top.style.display = "flex"; top.style.gap = "10px"; top.style.alignItems = "center"; top.style.flexWrap = "wrap";
    const code = document.createElement("b"); code.textContent = c.code; code.style.fontFamily = "var(--mono)";
    const note = document.createElement("span"); note.textContent = c.note || ""; note.style.color = "var(--muted)";
    const used = document.createElement("span"); used.className = "pill" + (c.used ? " quiet" : ""); used.textContent = c.used ? "used " + new Date(c.used).toLocaleString() : "not used yet";
    const sp = document.createElement("span"); sp.style.flex = "1";
    top.append(code, note, sp, used);
    if (!c.used) {
      const copy = document.createElement("button"); copy.type = "button"; copy.className = "linkish"; copy.style.marginTop = "0"; copy.textContent = "Copy link";
      copy.onclick = async () => { try { await navigator.clipboard.writeText(link); copy.textContent = "Copied"; } catch { prompt("Copy this link:", link); } };
      top.append(copy);
    }
    row.append(top); box.append(row);
  }
}
$("loginform").onsubmit = async (e) => {
  e.preventDefault(); pw = $("pw").value; $("loginerr").textContent = "";
  if (!pw) { $("loginerr").textContent = "Enter the password first."; return; }
  try { draw(await call("list")); $("login").hidden = true; $("panel").hidden = false; } catch (err) { $("loginerr").textContent = err.message; }
};
$("newform").onsubmit = async (e) => { e.preventDefault(); try { draw(await call("new", { note: $("note").value, count: $("count").value })); $("note").value = ""; } catch (err) { alert(err.message); } };
$("pause").onclick = async () => { try { draw(await call(state.paused ? "on" : "off")); } catch (err) { alert(err.message); } };
$("voiceform").onsubmit = async (e) => {
  e.preventDefault(); $("voiceerr").textContent = "";
  const key = $("voicekey").value.trim();
  if (!key) { $("voiceerr").textContent = "Paste the key first."; return; }
  $("voicesave").disabled = true; $("voicestate").textContent = "Checking the key with ElevenLabs…";
  try { draw(await call("voicekey", { key })); $("voicekey").value = ""; }
  catch (err) { $("voiceerr").textContent = err.message; draw(state); }
  finally { $("voicesave").disabled = false; }
};
$("voiceoff").onclick = async () => { if (!confirm("Remove the voice key? Visitors will hear the browser's voice.")) return; try { draw(await call("voicekeyoff")); } catch (err) { alert(err.message); } };
$("aiform").onsubmit = async (e) => {
  e.preventDefault(); $("aierr").textContent = "";
  const key = $("aikey").value.trim();
  if (!key) { $("aierr").textContent = "Paste the key first."; return; }
  $("aisave").disabled = true; $("aistate").textContent = "Checking the key with the AI service…";
  try { draw(await call("aikey", { key })); $("aikey").value = ""; }
  catch (err) { $("aierr").textContent = err.message; draw(state); }
  finally { $("aisave").disabled = false; }
};
$("aioff").onclick = async () => { if (!confirm("Remove the AI key? Vaani will use the key in the server settings, or stop answering if there is none.")) return; try { draw(await call("aikeyoff")); } catch (err) { alert(err.message); } };

function drawPeople(j) {
  $("peoplebox").hidden = !j.signin;
  const box = $("people"); box.textContent = "";
  if (!j.signin) return;
  if (!(j.people || []).length) { const p = document.createElement("p"); p.className = "small"; p.textContent = "Nobody has signed in yet."; box.append(p); return; }
  for (const p of j.people) {
    const row = document.createElement("div");
    row.style.cssText = "display:flex;gap:10px;align-items:center;flex-wrap:wrap;padding:8px 0;border-top:1px solid var(--line, #e5e7eb)";
    const who = document.createElement("div"); who.style.flex = "1"; who.style.minWidth = "200px";
    const n = document.createElement("b"); n.textContent = p.name || p.email;
    const sub = document.createElement("div"); sub.className = "small";
    sub.textContent = [p.email, p.company, p.vttRole && `Voice to Tick: ${p.vttRole}`, p.lastSeen && `last signed in ${new Date(p.lastSeen).toLocaleString()}`].filter(Boolean).join(" · ");
    who.append(n, sub);
    const sel = document.createElement("select"); sel.setAttribute("aria-label", `What ${p.name || p.email} may see`); sel.disabled = p.off;
    for (const [id, label] of [["", "Tasks only (no figures)"], ...j.views.map((v) => [v.id, v.label])]) {
      const o = document.createElement("option"); o.value = id; o.textContent = label; o.selected = (p.view || "") === id; sel.append(o);
    }
    sel.onchange = async () => { try { draw(await call("setview", { email: p.email, view: sel.value || null })); } catch (err) { alert(err.message); draw(state); } };
    const sw = document.createElement("button"); sw.type = "button"; sw.className = "linkish"; sw.style.marginTop = "0";
    sw.textContent = p.off ? "Switch on" : "Switch off";
    sw.onclick = async () => {
      if (!p.off && !confirm(`Switch off ${p.name || p.email}? They are signed out of Vaani at once and can't sign in again until you switch them on.`)) return;
      try { draw(await call(p.off ? "personon" : "personoff", { email: p.email })); } catch (err) { alert(err.message); }
    };
    const st = document.createElement("span"); st.className = "pill" + (p.off ? " quiet" : ""); st.textContent = p.off ? "switched off" : p.signedIn ? "signed in" : "signed out";
    row.append(who, sel, st, sw); box.append(row);
  }
}
