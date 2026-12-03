// Demo emails: sent through the Outlook app on this Mac (so no password is ever handled here), and only ever to the
// one demo inbox given in VAANI_DEMO_MAILTO, whoever the email is meant for. Each email says who it would really go to.
// Without VAANI_DEMO_MAILTO nothing is sent; the email is only returned (tests use this).
import { execFile } from "node:child_process";

const SCRIPT = ["on run argv", 'tell application "Microsoft Outlook"',
  "set m to make new outgoing message with properties {subject:item 1 of argv, content:item 2 of argv}",
  "make new recipient at m with properties {email address:{address:item 3 of argv}}", "send m", "end tell", "end run"];
const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** { subject, lines: [...], meantFor: "Name <email>" } → { sent, to, error? } */
export function sendDemoMail({ subject, lines, meantFor }) {
  const to = process.env.VAANI_DEMO_MAILTO || "";
  const body = [...lines, "", `(Vaani demo: this email would go to ${meantFor}. In the demo every email comes to this inbox instead.)`];
  const html = body.map((l) => (l ? `<p>${esc(l)}</p>` : "<br>")).join("");
  if (!to || !/^[^@\s]+@[^@\s]+$/.test(to)) return Promise.resolve({ sent: false, to: null, subject, body, error: "No demo inbox is set, so the email was not sent." });
  return new Promise((resolve) => {
    execFile("/usr/bin/osascript", [...SCRIPT.flatMap((l) => ["-e", l]), `[Vaani demo] ${subject}`, html, to], { timeout: 30000 }, (err) =>
      resolve(err ? { sent: false, to, subject, body, error: /not allowed|-1743/i.test(String(err.message)) ? "macOS has not allowed Vaani to use Outlook yet (System Settings, Privacy and Security, Automation)." : "Outlook could not send the email." } : { sent: true, to, subject, body }));
  });
}
