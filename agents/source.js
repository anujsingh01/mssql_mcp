// Finance and Service source: a clearly labelled STAND-IN (made-up data) until the company has receivables data
// and a clean ticket feed. The seed is the company pack's fixtures/finance-service.json; changes go to a state file so the
// seed never changes. To use real systems, replace these functions; the case runner stays the same.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pack from "../src/company.cjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SEED = pack.file("fixtures/finance-service.json");

export function createSource(stateFile = process.env.VAANI_AGENT_SOURCE_STATE || pack.data("finance-service-state.json")) {
  const read = () => {
    if (!fs.existsSync(stateFile)) { fs.mkdirSync(path.dirname(stateFile), { recursive: true }); fs.writeFileSync(stateFile, fs.readFileSync(SEED)); }
    return JSON.parse(fs.readFileSync(stateFile, "utf8"));
  };
  const write = (s) => fs.writeFileSync(stateFile, JSON.stringify(s, null, 2));
  // Saved even when fn throws: a lost reply must not lose a send that happened.
  const change = (fn) => { const s = read(); try { return fn(s); } finally { write(s); } };
  return {
    label: read()._label,
    now: () => read().clock,
    people: () => read().people,
    person: (id) => read().people.find((p) => p.id === id) || null,
    serviceIdentity: () => read().service_identity,
    invoice(id) {
      const s = read(), inv = s.invoices.find((i) => i.id === id);
      return inv ? { ...inv, dealer: s.dealers.find((d) => d.id === inv.dealer) } : null;
    },
    overdueInvoices() { const s = read(); return s.invoices.filter((i) => i.balance > 0 && i.due < s.clock.slice(0, 10)).map((i) => i.id); },
    dispute(invoiceId) { return read().disputes.filter((d) => d.invoice === invoiceId).at(-1) || null; },
    // The one outside effect in the demo: a reminder to a dealer. Simulated; the provider ignores a repeated key.
    sendReminder(key, payload) {
      return change((s) => {
        const mode = s.failNext; delete s.failNext;
        if (mode === "timeout_before_send") throw Object.assign(new Error("Mail service did not answer"), { timeout: true });
        const done = s.sent.find((x) => x.key === key);
        if (!done) s.sent.push({ key, ...payload, at: s.clock, ref: `MSG-${s.sent.length + 1001}` });
        if (mode === "timeout_after_send") throw Object.assign(new Error("Mail service did not answer"), { timeout: true });
        return s.sent.find((x) => x.key === key);
      });
    },
    lookupSend: (key) => read().sent.find((x) => x.key === key) || null,
    sentCount: () => read().sent.length,
    // Demo and test controls: things that happen in the outside world.
    postPayment: (invoiceId, amount) => change((s) => { const i = s.invoices.find((x) => x.id === invoiceId); i.balance = Math.max(0, i.balance - amount); s.payments.push({ invoice: invoiceId, amount, at: s.clock }); return i.balance; }),
    resolveDispute: (id, ref) => change((s) => { const d = s.disputes.find((x) => x.id === id); d.status = "resolved"; d.resolution = ref; d.resolved = s.clock; return d; }),
    addInvoice: (inv) => change((s) => { s.invoices.push(inv); }),
    setClock: (iso) => change((s) => { s.clock = iso; }),
    failNextSend: (mode) => change((s) => { s.failNext = mode; }),
  };
}

// For work people ask for themselves (Today's Follow up and Assign): the real clock, and the company's own people
// as the actors. There are no dealers or invoices here.
export function createLiveSource(people = [], identity = { id: "vaani", name: "Vaani", role: "service", branches: ["*"] }) {
  return {
    label: "Vaani (live clock)",
    now: () => new Date().toISOString(),
    people: () => people,
    person: (id) => people.find((p) => p.id === id) || null,
    serviceIdentity: () => identity,
    invoice: () => null,
    dispute: () => null,
  };
}
