# Builds docs/Vaani-Platform-Architecture.pdf  (run: uv run --with reportlab python scripts/make-architecture-pdf.py)
from reportlab.lib.pagesizes import A4
from reportlab.lib import colors
from reportlab.lib.units import mm
from reportlab.lib.styles import getSampleStyleSheet, ParagraphStyle
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.platypus import SimpleDocTemplate, Paragraph, Spacer, Table, TableStyle, PageBreak, KeepTogether
from reportlab.graphics.shapes import Drawing, Rect, String, Line, Polygon

OUT = "docs/Vaani-Platform-Architecture.pdf"
F = "/System/Library/Fonts/Supplemental/"
pdfmetrics.registerFont(TTFont("Arial", F + "Arial.ttf")); pdfmetrics.registerFont(TTFont("ArialB", F + "Arial Bold.ttf"))
ss = getSampleStyleSheet()
INK, MUTED, ACCENT, LINE, SOFT = colors.HexColor("#1d2433"), colors.HexColor("#5b6475"), colors.HexColor("#b4532a"), colors.HexColor("#d9dce3"), colors.HexColor("#f5f1ec")
PURPLE, PURPLE_BG, TEAL, TEAL_BG, GREY_BG = colors.HexColor("#3c3489"), colors.HexColor("#eeedfe"), colors.HexColor("#0f6e56"), colors.HexColor("#e1f5ee"), colors.HexColor("#f1efe8")
H1 = ParagraphStyle("H1", parent=ss["Title"], fontName="ArialB", fontSize=21, leading=25, textColor=INK, alignment=0, spaceAfter=3)
SUB = ParagraphStyle("SUB", parent=ss["Normal"], fontName="Arial", fontSize=10, leading=14, textColor=MUTED, spaceAfter=6)
H2 = ParagraphStyle("H2", parent=ss["Heading2"], fontName="ArialB", fontSize=13, leading=17, textColor=ACCENT, spaceBefore=10, spaceAfter=4, keepWithNext=1)
H3 = ParagraphStyle("H3", parent=ss["Heading3"], fontName="ArialB", fontSize=10.5, leading=14, textColor=INK, spaceBefore=6, spaceAfter=2, keepWithNext=1)
B = ParagraphStyle("B", parent=ss["Normal"], fontName="Arial", fontSize=9.5, leading=13.5, textColor=INK, spaceAfter=4)
SM = ParagraphStyle("SM", parent=B, fontSize=8.3, leading=11.5, textColor=MUTED)
CELL = ParagraphStyle("CELL", parent=B, fontSize=8.5, leading=11.4, spaceAfter=0)
CELLB = ParagraphStyle("CELLB", parent=CELL, fontName="ArialB")

def bullets(items): return [Paragraph(f"•&nbsp;&nbsp;{t}", ParagraphStyle("BL", parent=B, leftIndent=11, firstLineIndent=-8)) for t in items]
def table(rows, widths):
    data = [[Paragraph(str(c), CELLB if i == 0 or j == 0 else CELL) for j, c in enumerate(r)] for i, r in enumerate(rows)]
    t = Table(data, colWidths=widths, repeatRows=1)
    t.setStyle(TableStyle([("GRID", (0, 0), (-1, -1), 0.5, LINE), ("VALIGN", (0, 0), (-1, -1), "TOP"), ("BACKGROUND", (0, 0), (-1, 0), SOFT),
                           ("TOPPADDING", (0, 0), (-1, -1), 4), ("BOTTOMPADDING", (0, 0), (-1, -1), 4), ("LEFTPADDING", (0, 0), (-1, -1), 5)]))
    return t

def box(d, x, y, w, h, title, sub, fill, stroke, tcolor):
    d.add(Rect(x, y, w, h, rx=5, ry=5, fillColor=fill, strokeColor=stroke, strokeWidth=0.6))
    d.add(String(x + w / 2, y + h - 13, title, fontName="ArialB", fontSize=8.6, fillColor=tcolor, textAnchor="middle"))
    for i, line in enumerate(sub):
        d.add(String(x + w / 2, y + h - 25 - i * 10, line, fontName="Arial", fontSize=7.3, fillColor=tcolor, textAnchor="middle"))

def arrow(d, x1, y1, x2, y2, label=None):
    d.add(Line(x1, y1, x2, y2, strokeColor=MUTED, strokeWidth=0.8))
    import math
    a = math.atan2(y2 - y1, x2 - x1); s = 5
    d.add(Polygon([x2, y2, x2 - s * math.cos(a - 0.4), y2 - s * math.sin(a - 0.4), x2 - s * math.cos(a + 0.4), y2 - s * math.sin(a + 0.4)], fillColor=MUTED, strokeColor=MUTED))
    if label: d.add(String((x1 + x2) / 2 + 3, (y1 + y2) / 2 + 3, label, fontName="Arial", fontSize=6.8, fillColor=MUTED))

def diagram():
    W, H = 178 * mm, 112 * mm
    d = Drawing(W, H)
    # People and apps
    box(d, 8, H - 40, W - 16, 32, "People at each company", ["Web browser  ·  Mac / Windows app  ·  phone  ·  voice in their language"], GREY_BG, MUTED, INK)
    # Control plane
    cy, ch = H - 165, 112
    d.add(Rect(8, cy, W - 16, ch, rx=8, ry=8, fillColor=PURPLE_BG, strokeColor=PURPLE, strokeWidth=0.6))
    d.add(String(16, cy + ch - 13, "VAANI CLOUD (yours): shared by all companies, holds no business data", fontName="ArialB", fontSize=8.4, fillColor=PURPLE))
    bw, gap = (W - 16 - 5 * 8) / 4, 8
    xs = [16 + i * (bw + gap) for i in range(4)]
    box(d, xs[0], cy + 12, bw, 76, "Sign-in and companies", ["Company sign-in (SSO)", "company register", "subscriptions"], colors.white, PURPLE, PURPLE)
    box(d, xs[1], cy + 12, bw, 76, "Discovery Mode", ["interviews, question bank", "answers, gaps, conflicts", "summary + checklist PDF"], colors.white, PURPLE, PURPLE)
    box(d, xs[2], cy + 12, bw, 76, "Company setup", ["the company pack:", "definitions, sources, roles,", "rules, tests (versioned)"], colors.white, PURPLE, PURPLE)
    box(d, xs[3], cy + 12, bw, 76, "Quality", ["test questions per company", "model scorecard", "release gate"], colors.white, PURPLE, PURPLE)
    arrow(d, xs[1] + bw, cy + 50, xs[2], cy + 50)
    # Data planes
    dy, dh = 8, H - 182 - 8
    dw = (W - 16 - 10) / 2
    for i, (name, src) in enumerate([("TTK PRESTIGE: inside TTK's network", "SQL Server, Excel files"), ("NEXT COMPANY: inside their network", "their ERP / CRM / tickets")]):
        x = 8 + i * (dw + 10)
        d.add(Rect(x, dy, dw, dh, rx=8, ry=8, fillColor=TEAL_BG, strokeColor=TEAL, strokeWidth=0.6))
        d.add(String(x + 8, dy + dh - 13, name, fontName="ArialB", fontSize=8, fillColor=TEAL))
        iw = (dw - 24) / 2
        box(d, x + 8, dy + dh - 64, iw, 44, "Vaani engine", ["answers, cases, approvals", "keys: who sees what"], colors.white, TEAL, TEAL)
        box(d, x + 16 + iw, dy + dh - 64, iw, 44, "Private model", ["Qwen on their GPU", "(or Claude if allowed)"], colors.white, TEAL, TEAL)
        box(d, x + 8, dy + 8, iw, 38, "Connectors", [src], colors.white, TEAL, TEAL)
        box(d, x + 16 + iw, dy + 8, iw, 38, "Their data + audit log", ["never leaves the company"], colors.white, TEAL, TEAL)
    arrow(d, xs[1] + bw / 2, H - 40, xs[1] + bw / 2, cy + 88, None)
    arrow(d, 12, H - 40, 12, dy + dh, None)  # down the left edge: questions go straight to the company's own engine
    arrow(d, xs[2] + bw / 2, cy + 12, xs[2] + bw / 2, dy + dh, None)
    d.add(String(xs[2] + bw / 2 + 4, cy - 8, "approved company pack", fontName="Arial", fontSize=6.8, fillColor=MUTED))
    return d

def footer(c, d):
    c.saveState(); c.setFont("Arial", 7.5); c.setFillColor(MUTED)
    c.drawString(16 * mm, 9 * mm, "Vaani platform architecture · draft for review · 28 November 2026")
    c.drawRightString(A4[0] - 16 * mm, 9 * mm, f"Page {d.page}"); c.restoreState()

s = [Paragraph("Vaani platform architecture", H1),
     Paragraph("How Vaani grows from one company's app into a SaaS product for many companies, with Discovery Mode as the front door. A draft for review: the choices marked “to confirm” are recommendations, not decisions.", SUB)]

s += [Paragraph("1. The idea in one page", H2)]
s += bullets([
    "<b>Vaani is a SaaS product.</b> Each customer company is a separate <b>client</b>. TTK Prestige is client number one. A client's employees are <b>users</b> inside that client.",
    "<b>Two walls.</b> Wall 1 separates companies completely: nothing from one company is ever visible to another, not a total, not a name. Wall 2 separates people inside a company: the Chennai branch manager sees Chennai only. Wall 2 already works for TTK; wall 1 is what this architecture adds.",
    "<b>Discovery Mode is how a new client is set up.</b> Through conversation, it learns the company's departments, people, definitions, systems and who may see what. Its output is the <b>company pack</b>: the same setup that was built by hand for TTK over the past weeks.",
    "<b>Business data stays with the company.</b> Vaani's cloud runs sign-in, discovery, setup and quality checks for everyone. Each company's data, its connectors, its private model and its audit log run inside that company's own network (or a dedicated space for it).",
    "<b>The model is replaceable per company.</b> Claude today; each company's private model (for TTK: Qwen on the rented GPU) once it passes that company's tests.",
])
s += [Spacer(1, 4), diagram(), Paragraph("Everyday questions go straight from people to their own company's engine (left arrow); Vaani's cloud handles sign-in, discovery and setup, and sends each company its approved company pack.", SM)]

s += [PageBreak(), Paragraph("2. Choices to confirm", H2)]
s += [table([
    ["Choice", "Recommendation", "Why", "Alternatives"],
    ["Where Vaani runs", "<b>Hybrid</b>: Vaani cloud for sign-in, discovery, setup and quality; an engine per company inside its network", "Business data and AI traffic never leave the company; one place to update and support", "All in Vaani cloud (simpler, weaker privacy); a full copy per company (most private, hardest to support)"],
    ["How staff use it", "<b>Web first</b>, keep the Mac app, phone app next", "Web reaches every employee with no installation; the same screens serve all three", "Desktop only (today)"],
    ["Voice to Tick", "<b>Sold with Vaani</b>, behind a task connector", "Shared sign-in and people list; the connector lets a client keep its own task tool later", "Voice to Tick only, no connector"],
    ["Company sign-in", "<b>Single sign-on</b> (Microsoft 365 or Google Workspace) per company", "People use their work login; leavers lose access automatically", "Vaani's own passwords"],
    ["Discovery questions", "Start from the brief's six topics; replace with the client workbook when shared", "Work can start now", "Wait for the workbook"],
], [28 * mm, 52 * mm, 50 * mm, 48 * mm])]

s += [Paragraph("3. Wall 1: keeping companies apart", H2)]
s += bullets([
    "<b>A company ID on everything</b>: every record, file, cache entry, log line, task and model call carries it, and every request is checked against the signed-in person's company before anything is read.",
    "<b>Separate storage per company</b>: its own database and its own encryption keys, not shared tables with a filter. Deleting a company deletes its storage.",
    "<b>Separate engines</b>: each company's Vaani engine (answers, cases, approvals) connects only to that company's systems and model.",
    "<b>Nothing shared that could leak</b>: no cross-company caches or search indexes; model prompts never mix companies; question templates are shared, answers never are.",
    "<b>Tested on purpose</b>: automatic tests try to cross the wall (another company's case ID, project, task, export) and must be refused before any data is returned.",
])

s += [Paragraph("4. Wall 2: people inside a company", H2)]
s += [Paragraph("This is what Vaani already does for TTK, made per company:", B)]
s += bullets([
    "<b>Roles from the company's directory</b>: today a key file says Chennai sees Chennai; tomorrow the company's sign-in says who the person is and the company pack maps their role to a scope.",
    "<b>The server applies the scope</b> to every query; the AI never sees rows outside it (unchanged).",
    "<b>Department agents and approvals</b>: charters, Auto / Review / Block rules and the approval inbox, per company (built in Steps 01–03).",
])

s += [Paragraph("5. The company pack: what discovery produces", H2)]
s += [Paragraph("Everything Vaani needs to serve one company, kept as versioned data rather than code. For TTK each part exists today as a file; for the next client, discovery drafts it and the client approves it.", B)]
s += [table([
    ["Part of the pack", "What it holds", "TTK today", "Discovery topic that fills it"],
    ["Business memory", "Company facts, calendar effects, channel meanings", "config/business-context.md", "Workflow, definitions"],
    ["Metric definitions", "What “sales”, “budget”, “resolution time” mean, unit, time basis, exclusions", "Golden rules in code (src/golden.js)", "Department workflow, source details"],
    ["Sources and connectors", "Which systems, which tables, owners, refresh, access route", "Bi_Data over VPN, .env", "Source discovery, source details"],
    ["People, roles and scopes", "Who sees which branches, channels, fields", "config/keys.json", "Authority and IT"],
    ["Departments and rules", "Charters, Auto / Review / Block, approvers, escalation", "config/departments, policies", "Authority and IT"],
    ["Suggested questions and briefs", "What each role asks first", "Lists in the app", "Pilot objective"],
    ["Acceptance tests", "Questions with the expected answer from a trusted report", "eval/cases.json, test files", "Pilot agreement (“how will you know it is right?”)"],
], [32 * mm, 52 * mm, 44 * mm, 50 * mm])]
s += [Spacer(1, 3), Paragraph("A pack version is <b>drafted</b> by discovery, <b>reviewed</b> by the named owners (finance owns finance definitions; IT owns access), and <b>activated</b> by the sponsor. Its acceptance tests must pass before it goes live, and they run again on every change and every model swap.", B)]

s += [PageBreak(), Paragraph("6. Discovery Mode inside the platform", H2)]
s += [table([
    ["Part", "What it does"],
    ["Discovery workspace", "One per client project: sponsor, coordinator, departments, people, template version, status."],
    ["Question bank", "Shared templates (stable IDs, topic, target fields, roles, conditions) kept apart from answers. Rephrased in the person's language."],
    ["Interview service", "Each turn: load what this person may see, transcribe, ask the model for proposed facts and the next question, validate, save the turn, then speak. The backend chooses which topic is next; the model only proposes."],
    ["Answers and evidence", "Every fact keeps its source turn, author, scope and revision. States: proposed, confirmed, disputed, superseded. Whether the evidence was actually checked is tracked separately."],
    ["Gaps and handoffs", "“Neha knows” becomes a gap with a stable ID and one Voice to Tick task; Neha opens the question in Vaani from the task and answers there."],
    ["Calculators", "“Try on a sample” (SLA hours, savings) is computed by code from the confirmed rule, never by the model."],
    ["Conflicts and review", "Two different answers stay visible to the validator until resolved; downstream answers are flagged for re-review."],
    ["Summary, checklist, PDF", "Generated from confirmed records, versioned; a later change makes a new draft. The final export needs an authorised reviewer."],
    ["Into the company pack", "Confirmed definitions, sources, roles, rules and acceptance tests become a draft company pack."],
], [36 * mm, 142 * mm])]

s += [Paragraph("7. The life of a new client", H2)]
s += [table([
    ["Stage", "What happens", "Who"],
    ["1 Sign up", "Company created in Vaani cloud; sponsor and coordinator invited; sign-in connected", "Sponsor, Vaani team"],
    ["2 Discovery", "Departments interviewed by voice; gaps sent to owners through Voice to Tick; summary and checklist approved", "Client staff, Vaani"],
    ["3 Connect", "The company's engine installed in its network; connectors set up for the sources discovery named", "Client IT"],
    ["4 Prove", "Acceptance tests run against the client's trusted reports (like the 54 local-vs-live checks for TTK)", "Vaani, client validator"],
    ["5 Go live", "Pilot users get Vaani with their roles; department agents start in Review mode", "Sponsor"],
    ["6 Measure", "Before-and-after effort and accuracy, reviewed with the owner (brief page 13)", "Owner, sponsor"],
], [24 * mm, 116 * mm, 38 * mm])]

s += [Paragraph("8. Getting there from today, without breaking TTK", H2)]
s += [table([
    ["Phase", "What is built", "Done when"],
    ["P0 TTK as company #1", "Move TTK's files into a company pack (business memory, keys, departments, rules, tests); the code reads the pack instead of fixed files", "Every existing test still passes; TTK users notice nothing"],
    ["P1 Multi-company core", "Company register, company ID on every record, separate storage per company, the two-wall tests", "A second, made-up company runs beside TTK and every cross-company attempt is refused"],
    ["P2 Discovery: one full conversation", "Workspace, question bank (six topics), interview service, read-back, pause and resume, in the app", "The brief's Sales and Finance example runs end to end"],
    ["P3 Discovery: handoffs and export", "Voice to Tick link back, conflicts, calculators, summary, checklist, versioned PDF, the Service walkthrough", "The brief's pages 11–13 pass"],
    ["P4 Discovery → company pack", "Confirmed answers draft a company pack; review and activation; acceptance tests gate go-live", "A made-up client goes from discovery to a working pilot without hand-written setup"],
    ["P5 Web app and sign-in", "Browser version of the screens; single sign-on per company", "A client's staff use Vaani with their work login"],
    ["Alongside", "Private model per company (TTK's GPU from Monday), scored on that company's tests, including discovery conversations", "Each company's scorecard passes before its model is switched"],
], [34 * mm, 90 * mm, 54 * mm])]

s += [Paragraph("9. Open points", H2)]
s += bullets([
    "Confirm the choices in section 2 (hosting, apps, Voice to Tick, sign-in).",
    "Voice to Tick needs two additions for discovery: a link on each task back to the Vaani question, and a way for Vaani to see a task's status. A short instruction PDF for the Voice to Tick agent will follow.",
    "The client discovery workbook, if available, replaces the brief's example questions.",
    "Private speech: listening is on-device today; for clients requiring fully private processing, the natural cloud voices are replaced by an approved private voice.",
    "Data-protection terms per client (where data lives, retention, logs) are captured in discovery topic 5 and become part of the company pack.",
])

SimpleDocTemplate(OUT, pagesize=A4, leftMargin=16 * mm, rightMargin=16 * mm, topMargin=14 * mm, bottomMargin=15 * mm,
                  title="Vaani platform architecture", author="Vaani").build(s, onFirstPage=footer, onLaterPages=footer)
print("wrote", OUT)
