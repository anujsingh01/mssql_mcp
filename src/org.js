// The company's organisation: departments, who reports to whom, and who handles what (companies/<id>/org.json, or
// the made-up org-demo.json for demos and tests). suggestOwner() proposes who should do a piece of work, with its
// reasons, so Vaani can ask "give it to X?" instead of guessing. Nothing here creates tasks.
import pack from "./company.cjs";

let ORG = null;
export function loadOrg() {
  if (ORG) return ORG;
  for (const f of ["org.json", "org-demo.json"]) { try { ORG = pack.json(f); ORG.file = f; break; } catch {} }
  if (!ORG) return null;
  ORG.byId = new Map(ORG.people.map((p) => [p.id, p]));
  return ORG;
}
export const orgReady = () => !!loadOrg();
const norm = (s) => ` ${String(s || "").toLowerCase().replace(/[’']/g, "").replace(/\bstock-?outs?\b/g, "out of stock").replace(/[^\p{L}\p{N}&]+/gu, " ").replace(/\s+/g, " ").trim()} `;
// A phrase in the text, also with a plural ending on its last word ("dispatch" finds "dispatches").
const has = (text, phrase) => { const w = norm(phrase).trim(); return [w, w + "s", w + "es", w.replace(/s$/, "")].some((x) => x && text.includes(` ${x} `)); };
const DEPT_NAMES = { leadership: "Leadership", sales: "Sales", finance: "Finance", service: "Service", supply: "Supply chain", marketing: "Marketing", it: "Data and IT" };

/** The person and everyone above them, nearest first: who to remind, then whom to tell. */
export function chain(id) {
  const o = loadOrg(), out = []; let p = o?.byId.get(id);
  while (p) { out.push(p); p = p.reports_to ? o.byId.get(p.reports_to) : null; }
  return out;
}
export const personOf = (id) => loadOrg()?.byId.get(id) || null;
export const personForKey = (keyId) => loadOrg()?.people.find((p) => p.vaani_key === keyId) || null;
export const publicPerson = (p) => p && ({ id: p.id, name: p.name, title: p.title, department: DEPT_NAMES[p.dept] || p.dept, reports_to: p.reports_to ? personOf(p.reports_to)?.name : null,
  ...(p.branches ? { branches: p.branches } : {}), ...(p.regions ? { regions: p.regions } : {}), ...(p.channels ? { channels: p.channels } : {}), handles: p.handles || [] });

// Two words that are the same, allowing one letter more, less or different ("Priyan" for "Priya").
const nearWord = (a, b) => {
  if (a === b) return true; if (Math.abs(a.length - b.length) > 1 || Math.min(a.length, b.length) < 4) return false;
  let i = 0, j = 0, d = 0;
  while (i < a.length && j < b.length) { if (a[i] === b[j]) { i++; j++; continue; } if (++d > 1) return false; if (a.length > b.length) i++; else if (b.length > a.length) j++; else { i++; j++; } }
  return d + (a.length - i) + (b.length - j) <= 1;
};
/** People by name, title, department or what they handle; a name may be slightly misheard. */
export function findOrgPeople(q) {
  const o = loadOrg(); if (!o) return [];
  const n = norm(q).trim();
  const exact = o.people.filter((p) => [p.name, p.title, DEPT_NAMES[p.dept], ...(p.handles || []), ...(p.branches || []), ...(p.regions || [])].some((x) => norm(x).includes(` ${n}`) || norm(x).trim().startsWith(n)));
  if (exact.length) return exact;
  const words = n.split(" ").filter(Boolean);
  const near = o.people.filter((p) => { const nw = norm(p.name).trim().split(" "); return words.length && words.every((w) => nw.some((x) => nearWord(w, x))); });
  if (near.length) return near;
  // Last try, for a name heard as other words ("Sir Eshire" for Suresh Iyer): compare the letters without spaces,
  // and accept only a clear best match.
  const flat = (x) => norm(x).replace(/[^a-z]/g, "");
  const sim = (a, b) => { const m = a.length, k = b.length, d = Array.from({ length: m + 1 }, (_, i) => [i, ...Array(k).fill(0)]); for (let j = 1; j <= k; j++) d[0][j] = j;
    for (let i = 1; i <= m; i++) for (let j = 1; j <= k; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    return 1 - d[m][k] / Math.max(m, k, 1); };
  const heard = flat(n); if (heard.length < 5) return [];
  const ranked = o.people.map((p) => ({ p, s: sim(heard, flat(p.name)) })).sort((a, b) => b.s - a.s);
  return ranked[0].s >= 0.6 && ranked[0].s - (ranked[1]?.s || 0) >= 0.15 ? [ranked[0].p] : [];
}

/** The organisation as short lines, for the brain to read (one department, or all). */
export function orgLines(dept) {
  const o = loadOrg(); if (!o) return [];
  return o.people.filter((p) => !dept || p.dept === dept || DEPT_NAMES[p.dept]?.toLowerCase() === String(dept).toLowerCase())
    .map((p) => `${p.name} (${p.title}, ${DEPT_NAMES[p.dept] || p.dept}${p.reports_to ? `, reports to ${personOf(p.reports_to)?.name}` : ""}${p.branches ? `, ${p.branches.join("/")}` : p.regions ? `, ${p.regions.join("/")}` : ""}): ${(p.handles || []).join(", ")}`);
}

/**
 * Who should do this work? Returns the department (and why), up to three people ranked, with reasons, and the
 * manager chain of the first one. branch / region / channel / department may be given; otherwise they are read from
 * the words of the task.
 */
export function suggestOwner({ task, department, branch, region, channel }) {
  const o = loadOrg(); if (!o) return { error: "No organisation is set up for this company yet." };
  const t = norm(task);
  // Where: a branch, region or channel named in the task (or given).
  const branches = [...new Set(o.people.flatMap((p) => p.branches || []))], regions = ["South", "North", "East", "West"];
  const channels = [...new Set(o.people.flatMap((p) => p.channels || []))];
  branch ||= branches.find((b) => has(t, b)); region ||= regions.find((r) => has(t, r));
  channel ||= channels.find((c) => has(t, c)) || (/ (e-?commerce|online|flipkart|amazon|marketplace|q-?com|quick commerce) /.test(t) ? "E-Comm B2C" : undefined);
  if (branch && !region) region = o.people.find((p) => (p.branches || []).includes(branch))?.regions?.[0];
  // Which department: the topic words in the task (the most specific match wins), else Sales.
  let dept = department && Object.entries(DEPT_NAMES).find(([k, v]) => k === department.toLowerCase() || v.toLowerCase() === department.toLowerCase())?.[0];
  let deptWhy = dept ? "named in the request" : "";
  if (!dept) {
    let best = null;
    for (const tp of o.topics) for (const w of tp.words) if (has(t, w) && (!best || w.length > best.w.length)) best = { dept: tp.dept, w };
    dept = best ? best.dept : "sales"; deptWhy = best ? `the request is about “${best.w}”` : "it is about sales, the default";
  }
  const wantsHead = o.heads_for.some((w) => has(t, w));
  const scored = o.people.filter((p) => p.dept === dept).map((p) => {
    let s = 0; const why = [];
    for (const h of p.handles || []) if (has(t, h) || (h.split(" ").length > 1 && h.split(" ").every((w) => has(t, w)))) { s += 4; why.push(`handles ${h}`); }
    if (branch) { if ((p.branches || []).includes(branch)) { s += 6; why.push(`covers ${branch}`); } else if (p.branches) s -= 6; }
    if (region) { if ((p.regions || []).includes(region)) { s += 3; if (!branch || !p.branches) why.push(`covers the ${region}`); } else if (p.regions) s -= 4; }
    if (channel) { if ((p.channels || []).includes(channel)) { s += 6; why.push("runs that channel"); } }
    if (wantsHead) { if (p.level === 2) { s += 8; why.push("decisions sit with the department head"); } }
    else if (branch) { if (p.level === 4) s += 2; if (p.level === 5 && / (visit|visits|call|calls|meet|go and see) /.test(t)) { s += 9; why.push("does the dealer visits"); } }
    else if (region) { if (p.level === 3 && p.regions) { s += 3; why.push("leads that region"); } }
    else if (p.level === 3) s += 1;
    if (p.level === 2 && !wantsHead) s -= 1; // heads delegate day-to-day work
    return { p, s, why };
  }).sort((a, b) => b.s - a.s || a.p.level - b.p.level);
  const top = scored.slice(0, 3).map(({ p, s, why }) => ({ id: p.id, name: p.name, title: p.title, score: s, why: why.length ? why.join("; ") : `works in ${DEPT_NAMES[dept]}` }));
  const first = top[0];
  return {
    department: DEPT_NAMES[dept], department_why: deptWhy, read_from_task: { branch: branch || null, region: region || null, channel: channel || null, decision: wantsHead },
    suggestions: top, sure: !!first && (scored.length < 2 || scored[0].s - scored[1].s >= 2),
    escalation: first ? chain(first.id).slice(1).map((p) => `${p.name} (${p.title})`) : [],
    note: first && (scored.length < 2 || scored[0].s - scored[1].s >= 2) ? "Ask the person to confirm before creating the task." : "Two people fit about equally: ask which one.",
  };
}
