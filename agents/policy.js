// Who may the agent act for, and how? A standing rule says Auto, Review or Block for an agent, action and branches.
// Precedence: no rule or an explicit Block stops the action; Review beats Auto. The person (or service identity)
// asking limits the branches further: the agent never works outside both scopes.
const all = (b) => b === "*" || (Array.isArray(b) && b.includes("*"));
const covers = (b, branch) => all(b) || b.includes(branch);

// A charter (or person) with "*" works in every branch, so the other side's branches decide.
export function effectiveBranches(actor, charter) {
  if (all(actor.branches)) return charter.branches;
  if (all(charter.branches)) return actor.branches;
  return charter.branches.filter((b) => actor.branches.includes(b));
}

export function decide(store, charter, { action, branch, actor }) {
  if (![...charter.read_tools, ...charter.proposed_actions].includes(action)) return { mode: "block", reason: `"${action}" is not in the ${charter.name} charter.`, rule_ids: [] };
  if (!covers(effectiveBranches(actor, charter), branch)) return { mode: "block", reason: `${branch} is outside the scope of ${actor.name || actor.id} and the ${charter.name} agent.`, rule_ids: [] };
  const rules = store.all("SELECT * FROM rules WHERE agent = ? AND action = ? AND superseded_at IS NULL", charter.id, action)
    .filter((r) => covers(JSON.parse(r.branches), branch));
  if (!rules.length) return { mode: "block", reason: `No rule lets the ${charter.name} agent ${action.replace(/_/g, " ")} in ${branch}.`, rule_ids: [] };
  const pick = (m) => rules.filter((r) => r.mode === m);
  for (const m of ["block", "review", "auto"]) {
    const hit = pick(m);
    if (hit.length) return { mode: m, rule_ids: hit.map((r) => r.id), reason: hit.map((r) => `rule ${r.rule_key} v${r.version}${r.reason ? ` (${r.reason})` : ""}`).join("; ") };
  }
}

/** Seeds version 1 of the starting rules, once. */
export function seedRules(store, seed, at) {
  if (store.one("SELECT COUNT(*) n FROM rules").n) return;
  for (const r of seed.rules) {
    const branches = JSON.stringify(r.branches === "*" ? "*" : r.branches);
    store.run("INSERT INTO rules (rule_key, version, agent, action, branches, mode, author, reason, effective_at) VALUES (?, 1, ?, ?, ?, ?, 'seed', 'starting rule', ?)",
      `${r.agent}:${r.action}:${branches}`, r.agent, r.action, branches, r.mode, at);
  }
}
