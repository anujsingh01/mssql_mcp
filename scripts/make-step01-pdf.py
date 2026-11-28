# Builds docs/Step-01-Department-Agents-Integration-Map.pdf  (run: uv run --with reportlab python scripts/make-step01-pdf.py)
from reportlab.lib.pagesizes import A4
from reportlab.lib import colors
from reportlab.lib.units import mm
from reportlab.lib.styles import getSampleStyleSheet, ParagraphStyle
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.platypus import SimpleDocTemplate, Paragraph, Spacer, Table, TableStyle, PageBreak

OUT = "docs/Step-01-Department-Agents-Integration-Map.pdf"
F = "/System/Library/Fonts/Supplemental/"
pdfmetrics.registerFont(TTFont("Arial", F + "Arial.ttf")); pdfmetrics.registerFont(TTFont("ArialB", F + "Arial Bold.ttf"))
ss = getSampleStyleSheet()
INK, MUTED, ACCENT, LINE, SOFT = colors.HexColor("#1d2433"), colors.HexColor("#5b6475"), colors.HexColor("#b4532a"), colors.HexColor("#d9dce3"), colors.HexColor("#f5f1ec")
GOOD, MID, NEW = colors.HexColor("#e7f3ec"), colors.HexColor("#fdf3e1"), colors.HexColor("#fbe9e7")
H1 = ParagraphStyle("H1", parent=ss["Title"], fontName="ArialB", fontSize=20, leading=24, textColor=INK, alignment=0, spaceAfter=3)
SUB = ParagraphStyle("SUB", parent=ss["Normal"], fontName="Arial", fontSize=10, leading=14, textColor=MUTED, spaceAfter=6)
H2 = ParagraphStyle("H2", parent=ss["Heading2"], fontName="ArialB", fontSize=13, leading=17, textColor=ACCENT, spaceBefore=10, spaceAfter=4, keepWithNext=1)
B = ParagraphStyle("B", parent=ss["Normal"], fontName="Arial", fontSize=9.5, leading=13.5, textColor=INK, spaceAfter=4)
SM = ParagraphStyle("SM", parent=B, fontSize=8.3, leading=11.5, textColor=MUTED)
CELL = ParagraphStyle("CELL", parent=B, fontSize=8.5, leading=11.4, spaceAfter=0)
CELLB = ParagraphStyle("CELLB", parent=CELL, fontName="ArialB")

def bullets(items): return [Paragraph(f"•&nbsp;&nbsp;{t}", ParagraphStyle("BL", parent=B, leftIndent=11, firstLineIndent=-8)) for t in items]
def table(rows, widths, shade_col=None):
    data = [[Paragraph(str(c), CELLB if i == 0 or j == 0 else CELL) for j, c in enumerate(r)] for i, r in enumerate(rows)]
    t = Table(data, colWidths=widths, repeatRows=1)
    st = [("GRID", (0, 0), (-1, -1), 0.5, LINE), ("VALIGN", (0, 0), (-1, -1), "TOP"), ("BACKGROUND", (0, 0), (-1, 0), SOFT),
          ("TOPPADDING", (0, 0), (-1, -1), 4), ("BOTTOMPADDING", (0, 0), (-1, -1), 4), ("LEFTPADDING", (0, 0), (-1, -1), 5)]
    if shade_col is not None:  # colour the verdict column: green reuse, amber extend/partial, red new/missing
        for i, r in enumerate(rows[1:], start=1):
            v = r[shade_col].lower()
            st.append(("BACKGROUND", (shade_col, i), (shade_col, i), GOOD if v.startswith(("reuse", "ready")) else NEW if v.startswith(("build", "blocked", "not in")) else MID))
    t.setStyle(TableStyle(st)); return t

def footer(c, d):
    c.saveState(); c.setFont("Arial", 7.5); c.setFillColor(MUTED)
    c.drawString(16 * mm, 9 * mm, "Department agents · Step 01: integration map · TTK Prestige AI · 28 November 2026")
    c.drawRightString(A4[0] - 16 * mm, 9 * mm, f"Page {d.page}"); c.restoreState()

s = [Paragraph("Department agents: Step 01 integration map", H1),
     Paragraph("What Vaani already provides for the Department Agent Architecture Framework, what must be extended or built, a TTK department roster with open questions, and the proposed Finance case lifecycle. Nothing has been built yet; this is for review.", SUB)]

s += [Paragraph("1. The short version", H2)]
s += bullets([
    "<b>About half the framework already exists in Vaani:</b> the data gateway with per-person permissions, the swappable model adapter, the model test set, certified metric definitions with receipts, the fast morning copy and voice in Indian languages.",
    "<b>The new half is \"doing work\":</b> cases that pause and resume, scheduled checks, a policy engine (Auto / Review / Block), a manager approval inbox, an executor with receipts, and department handoffs.",
    "<b>The full database scan (all 172 tables, 28 Nov) found more than expected:</b> current data for manufacturing and quality inspection, purchasing and plant stock, budget and latest estimate, dealer schemes, orders, store sales and service tickets. Sales and supply chain are already in Vaani.",
    "<b>Two gaps for the framework's own example:</b> no dealer receivables (outstanding) data exists anywhere in the database, and the current service tickets (table TICKET_TEST) have their day and month mixed up when loaded. So the Finance and Service demo runs on synthetic data, as the framework allows, until IT fixes both.",
    "<b>Vaani can only read TTK's database.</b> Real actions in the POC go through Voice to Tick (tasks) or are simulated. No SAP or CRM writes.",
])

s += [Paragraph("2. Integration map: framework part → what Vaani has today", H2)]
s += [table([
    ["Framework part", "In Vaani today", "Verdict", "What changes"],
    ["MCP gateway and source access", "Key server (src/server.js) with one key per person; the server adds branch, region, channel, segment and customer filters to every query and refuses out-of-scope requests; every call is audited (logs/audit.jsonl).", "Reuse", "Add write tools that only run through the policy check; a named service identity for scheduled work."],
    ["Source systems", "Bi_Data on SQL Server, read-only login. Voice to Tick for tasks (read and write through its API). Demo project data (Jaipur case).", "Extend", "Real actions limited to Voice to Tick until IT grants other write access."],
    ["Agent and model adapter", "Vaani's own controller (brain/agent.js) with replaceable models: Claude, Ollama, vLLM. Shared rules file. Brain choice in Settings.", "Reuse", "Planner returns a validated structured choice: propose an action, wait, or escalate."],
    ["Model evaluation", "12-question scorecard, live watch view, approved-answer collection.", "Extend", "Add labelled case scenarios: right decision, wrong automatic action, missed escalation, speed, cost."],
    ["Metric definitions", "Certified sales tools with the golden rules; every answer carries a receipt (rules, data date, comparison, rows hidden by the key). KPI spec checked against Power BI.", "Extend", "A registry per department: owner, source, unit, time basis, filters, drill-down, refresh."],
    ["Fast reporting", "Morning copy of sales on this Mac (about 1 s per answer against 18 s live), with freshness check and live fallback.", "Reuse", "Add department summaries (dealer by day, queue by status) when those sources are connected."],
    ["Historical and current answers", "Pins re-run their question fresh; receipts show the data date.", "Extend", "Save exact past answers with as-of time and scope; re-check rights before reuse."],
    ["Case and event store", "None. Voice to Tick stores tasks and events with duplicate protection; demo projects keep a state file.", "Build new", "A case store: goal, owner, status, source record, evidence, due date, parent case, waiting reason."],
    ["Scheduled checks and event triggers", "Only the morning data refresh and the once-a-day brief, while the app is open.", "Build new", "A scheduler on a company server (a laptop cannot run checks overnight)."],
    ["Policy engine and approvals", "Keys control what people can read; nothing controls actions yet.", "Build new", "Versioned Auto / Review / Block rules; one-time approvals bound to record, payload and expiry."],
    ["Executor and receipts", "Demo project tasks already use a stable action ID and check after a lost reply before retrying; Voice to Tick writes use duplicate-safe keys.", "Extend", "A general executor: re-check, act once, verify, record a receipt; unknown outcomes go to the case owner."],
    ["Approval inbox and operations view", "Vaani screens: answers, pins, meeting notes, Settings.", "Build new", "Manager inbox: open cases, evidence, Approve once / Reject, expiry, missed deadlines, blocked reasons."],
    ["Voice review and company memory", "On-device listening, Indian voices, Hindi; \"Correct this\" and \"✓ Correct answer\"; business memory file.", "Extend", "Confirm one highlighted fact; \"this invoice only, or future ones like it?\"; rules saved with owner and version."],
    ["Sign-in", "Demo person picker. Voice to Tick has real sign-in.", "Extend", "Microsoft 365 company sign-in when hosted for the team (not needed for the POC demo)."],
], [30 * mm, 66 * mm, 16 * mm, 66 * mm], shade_col=2)]

s += [PageBreak(), Paragraph("3. TTK department roster (proposed, to confirm)", H2)]
s += [Paragraph("The framework's 12 departments are an illustration. Below is TTK's version, based on a scan of all 172 tables on 28 November 2026 (latest date in each source shown). Owners are role guesses until TTK confirms the organisation chart, branch boundaries and approvers.", B)]
s += [table([
    ["Department", "A first case for its agent", "Data in Bi_Data", "Readiness", "Owner (to confirm)"],
    ["Sales", "Regular customer stops buying; branch behind this month's target", "Sales invoices (17.3M lines, daily), targets", "Ready (real data, in Vaani today)", "National sales head; branch managers"],
    ["Supply chain / inventory", "Fast-moving product below 15 days of cover", "SAP stock, stock cover, plant transfers", "Ready (real data, in Vaani today)", "Supply chain head"],
    ["Management (owner)", "Cross-department exception, e.g. a branch on target while transfers into it triple", "Watchdog data-health checks", "Ready (owner key)", "MD / owner"],
    ["Quality / manufacturing", "Batch fails inspection or scrap jumps on a production line", "SAP production orders with inspection verdict, accepted and scrap quantity (230K lots, to 27 Nov; 24,738 lots had scrap)", "Ready (real data, not in Vaani yet)", "Plant head; quality head"],
    ["Procurement", "Supplier delivery late against the purchase order; material late for an installation (Jaipur case)", "Purchase receipts from 1,102 suppliers (1.2M rows, current); plant stock incl. blocked and in-transit (updated today)", "Ready (real data, not in Vaani yet)", "Procurement head"],
    ["Finance", "Overdue dealer payment with a delivery dispute (framework example); branch behind budget", "Budget by branch, channel, product and month (FY27); latest estimate to Mar 2027; dealer schemes. No receivables data anywhere.", "Partial: budget real; collections synthetic", "Head of Finance"],
    ["Service", "Overdue tickets by service centre; a dispute that pauses a Finance follow-up", "TICKET_TEST: about 47,000 tickets a month, current, but day and month mixed up on load. Older CRM and VCare ticket tables stop in 2024.", "Partial: data current, dates need an IT fix", "Service head"],
    ["Dealer channel (EasyDMS)", "Dealer sell-out slowing while stock with the dealer grows", "EasyDMS sales (4.9M), sub-dealer master, dealer stock", "Data seen, not explored", "Channel head"],
    ["Own stores (PSK)", "Store sales dropping against last year", "PXL store sales (14.6M) and payments, current to 27 Nov", "Data seen, not explored", "Retail head"],
    ["Order desk", "Orders waiting too long to be invoiced", "Orders / demand lines (16.8M), uploaded 27 Nov", "Data seen, not explored", "Sales operations"],
    ["Field sales force", "Planned dealer visits missed", "SFA journey plans (93K); only 323 of 696 reps named", "Data seen, not explored", "Regional sales managers"],
    ["IT", "Access request; IT purchase awaiting payment", "IT helpdesk tickets stop in June 2024; IT purchase orders and payments current (to 26 Nov)", "Partial", "IT manager"],
    ["Marketing", "Market-share change", "MarketPulse (309K) not explored", "Not explored", "Marketing head"],
    ["HR", "New starter checklist", "No HR data in Bi_Data", "Not in Bi_Data (tasks only, through Voice to Tick)", "HR head"],
], [26 * mm, 40 * mm, 46 * mm, 30 * mm, 36 * mm], shade_col=3)]

s += [PageBreak(), Paragraph("4. Proposed Finance case lifecycle (TTK version of the framework's page 4)", H2)]
s += [Paragraph("Illustrative, on synthetic data: dealer <b>Sri Balaji Agencies, Chennai branch</b>, invoice of <b>Rs 2.4 lakh</b>, 45 days overdue; the dealer reports a damaged delivery of pressure cookers. Finance owns the case throughout; Service answers the dispute question.", B)]
s += [table([
    ["Stage", "What happens", "Saved in the case", "Policy"],
    ["1 Open", "The morning check finds the overdue invoice and opens (or resumes) its collection case.", "Case key, branch, dealer, invoice, event ID, Finance owner", "Auto"],
    ["2 Investigate", "Finance agent reads the balance through the key server and asks Service for the dispute status.", "Sources and timestamps; a scoped handoff to Service", "Auto (reads only)"],
    ["3 Wait", "Service confirms an open dispute. Finance pauses follow-up and sets a recheck date.", "Waiting reason, responsible department, deadline, escalation owner", "Auto"],
    ["4 Resume", "Service closes the dispute; that event wakes the case. Finance re-reads the current balance.", "Resolution reference, fresh balance", "Auto"],
    ["5 Decide", "Paid: close the case. Still due: draft the exact reminder for the branch finance manager.", "Close reason, or a pending approval with recipient, message, expiry", "Review"],
    ["6 Act", "If approved, re-check the balance first; a new payment cancels the reminder. Send once.", "One execution receipt, or why a stale or rejected proposal stopped", "Review → act once"],
    ["7 Verify", "Confirm it was sent; if the balance is still open, set the next review.", "Outcome and next review date; case stays open until paid", "Auto"],
], [22 * mm, 72 * mm, 56 * mm, 28 * mm])]
s += [Spacer(1, 4), Paragraph("<b>Proposed Finance rules:</b> Auto = read balances, schedule rechecks, create an internal Voice to Tick task. Review = any message to a dealer, putting a dealer on credit hold. Block = write-offs and credit-limit changes through the agent (no approver can override).", B)]

s += [Paragraph("5. Open questions and assumptions", H2)]
s += [table([
    ["#", "Question", "Who can answer"],
    ["1", "Dealer outstanding / receivables (SAP finance) is not in Bi_Data at all. Can IT add a daily extract? Finance collection cases depend on it.", "IT / SAP team"],
    ["2", "TTK's real organisation chart: which departments, who owns each, branch boundaries and approvers.", "Management / HR"],
    ["3", "Where may agents really act in the POC? Proposal: Voice to Tick tasks only; everything else simulated.", "You / IT"],
    ["4", "Is TICKET_TEST the live service ticket feed (its name says test)? Its dates have day and month swapped on load; can IT fix the load? Service deadline cases depend on it.", "IT"],
    ["5", "A company server for scheduled checks and the case store (they cannot run on a laptop overnight).", "IT"],
    ["6", "Private voice: the framework asks for private speech processing. Listening is already on-device; the natural voices (ElevenLabs, Microsoft) are cloud services.", "You"],
    ["7", "The first two departments for the POC. Framework: Finance + Service (synthetic). Alternatives with real data: Quality + Procurement, or Sales + Supply chain.", "You"],
], [8 * mm, 128 * mm, 42 * mm])]

s += [Paragraph("6. What comes next", H2)]
s += bullets([
    "<b>Step 02:</b> department charters and the permission path (Auto / Review / Block, one-time approvals, audited rule changes, case store) for the two chosen departments.",
    "<b>Step 03:</b> replay the full case on simulated effects: pause, handoff, resume, approve, reject, revoke, verify, close, shown in a manager inbox in Vaani.",
    "<b>Step 04:</b> run the same labelled cases on Claude and the in-house model before switching on any real action.",
])

SimpleDocTemplate(OUT, pagesize=A4, leftMargin=16 * mm, rightMargin=16 * mm, topMargin=14 * mm, bottomMargin=15 * mm,
                  title="Department agents: Step 01 integration map", author="TTK Prestige AI").build(s, onFirstPage=footer, onLaterPages=footer)
print("wrote", OUT)
