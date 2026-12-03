// Who should do it: the demo organisation (made-up people) and suggestOwner's choices for everyday meeting actions.
process.env.VAANI_COMPANY ||= "ttk-prestige";
const { suggestOwner, chain, loadOrg, personForKey } = await import("../src/org.js");
let pass = 0, fail = 0;
const check = (name, ok, detail = "") => { if (ok) pass++; else { fail++; console.log(`   FAIL  ${name}${detail ? "  — " + detail : ""}`); } };
check("The demo organisation loads, marked as made up", loadOrg()?.demo === true && loadOrg().people.length >= 30);
check("Every manager in the organisation exists", loadOrg().people.every((p) => !p.reports_to || loadOrg().byId.has(p.reports_to)));
check("The chain goes up to the managing director", chain("se-jaipur").map((p) => p.id).join(">") === "se-jaipur>bm-jaipur>rh-north>hos>md");
check("Vaani sign-ins map to people (Head of Sales → Arjun Mehta)", personForKey("sales-head")?.name === "Arjun Mehta");
const cases = [
  ["Check why Jaipur dealer orders dropped this month", "bm-jaipur"],
  ["Visit the two quiet dealers in Chennai this week", "se-chennai"],
  ["Follow up on Moonstone Ventures outstanding payment", "ar"],
  ["Jaipur showroom installation complaints are piling up", "sv-north"],
  ["Mixer grinders are out of stock in Bangalore", "plan"],
  ["Flipkart orders fell sharply this month", "ch-ecom"],
  ["Fix the duplicate customer names in SAP", "mdm"],
  ["The dashboard tables compare with the full year, get them corrected", "bi"],
  ["Decide the budget for the festive scheme", "hmk"],
  ["South region is behind target, put a recovery plan together", "rh-south"],
  ["Approve a change to the dealer credit policy", "cfo"],
  ["Dispatches to Pune dealers are getting delayed", "wh"],
  ["Pune sales dropped this quarter, find out why", "bm-pune"],
  ["Credit notes are not matching the dashboard revenue, reconcile them", "mis"],
];
for (const [task, want] of cases) {
  const r = suggestOwner({ task });
  check(`“${task}” → ${loadOrg().byId.get(want).name}`, r.suggestions[0]?.id === want, `${r.department}: ${r.suggestions.map((s) => `${s.name} ${s.score}`).join(", ")}`);
}
const r = suggestOwner({ task: "Check why Jaipur dealer orders dropped this month" });
check("A suggestion says why, and who to escalate to", /Jaipur/.test(r.suggestions[0].why) && r.escalation[0].startsWith("Rohit Sharma"), JSON.stringify(r.suggestions[0]));
console.log(`${pass} passed, ${fail} failed`);
process.exitCode = fail ? 1 : 0;
