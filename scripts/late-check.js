// Checks the demo task board for late tasks and sends the reminders that are due (owner, assigner, department head).
// Run by Vaani every few hours while the demo board is on. Usage: VAANI_TASKS=demo VAANI_DEMO_MAILTO=... node scripts/late-check.js
import { lateCheck } from "../src/demo-board.js";
const r = await lateCheck();
process.stdout.write(JSON.stringify({ reminders: r.reminders.length, sent: r.reminders.filter((x) => x.sent).length }) + "\n");
