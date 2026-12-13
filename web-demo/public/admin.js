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
  $("voicestate").textContent = v.on ? (v.saved ? `On: visitors hear Vaani's own voice. Key saved ${new Date(v.saved).toLocaleString()}.` : "On: visitors hear Vaani's own voice (key set in the server settings).")
    : "Off: visitors hear the browser's voice. Paste an ElevenLabs key to turn on Vaani's own voice.";
  $("voicesave").textContent = v.on ? "Replace key" : "Save key";
  $("voiceoff").hidden = !v.saved;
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
