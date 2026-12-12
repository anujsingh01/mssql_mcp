# Builds docs/Vaani-on-the-Web-Request-to-IT.pdf  (run: uv run --with reportlab python scripts/make-web-it-request-pdf.py)
from reportlab.lib.pagesizes import A4
from reportlab.lib import colors
from reportlab.lib.units import mm
from reportlab.lib.styles import getSampleStyleSheet, ParagraphStyle
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.lib.fonts import addMapping
from reportlab.platypus import SimpleDocTemplate, Paragraph, Spacer, Table, TableStyle, KeepTogether

OUT = "docs/Vaani-on-the-Web-Request-to-IT.pdf"
F = "/System/Library/Fonts/Supplemental/"
pdfmetrics.registerFont(TTFont("Arial", F + "Arial.ttf")); pdfmetrics.registerFont(TTFont("ArialB", F + "Arial Bold.ttf"))
addMapping("Arial", 0, 0, "Arial"); addMapping("Arial", 1, 0, "ArialB"); addMapping("Arial", 0, 1, "Arial"); addMapping("Arial", 1, 1, "ArialB")
ss = getSampleStyleSheet()
INK, MUTED, ACCENT, LINE, SOFT = colors.HexColor("#1d2433"), colors.HexColor("#5b6475"), colors.HexColor("#3c3489"), colors.HexColor("#d9dce3"), colors.HexColor("#f3f2f8")
H1 = ParagraphStyle("H1", parent=ss["Title"], fontName="ArialB", fontSize=20, leading=25, textColor=INK, alignment=0, spaceAfter=3)
SUB = ParagraphStyle("SUB", parent=ss["Normal"], fontName="Arial", fontSize=10, leading=14, textColor=MUTED, spaceAfter=8)
H2 = ParagraphStyle("H2", parent=ss["Heading2"], fontName="ArialB", fontSize=12.5, leading=17, textColor=ACCENT, spaceBefore=6, spaceAfter=3)
B = ParagraphStyle("B", parent=ss["Normal"], fontName="Arial", fontSize=9.2, leading=12.6, textColor=INK, spaceAfter=4)
CELL = ParagraphStyle("CELL", parent=B, fontSize=8.4, leading=11, spaceAfter=0)
CELLB = ParagraphStyle("CELLB", parent=CELL, fontName="ArialB")
SM = ParagraphStyle("SM", parent=B, fontSize=8.3, leading=11.5, textColor=MUTED)

def P(t, s=B): return Paragraph(t, s)
def bullets(items): return [Paragraph(f"•&nbsp;&nbsp;{t}", ParagraphStyle("BL", parent=B, leftIndent=12, firstLineIndent=-9, spaceAfter=2.5)) for t in items]
def table(rows, widths):
    data = [[Paragraph(c, CELLB if (i == 0 or j == 0) else CELL) for j, c in enumerate(r)] for i, r in enumerate(rows)]
    t = Table(data, colWidths=widths, repeatRows=1)
    t.setStyle(TableStyle([("GRID", (0, 0), (-1, -1), 0.4, LINE), ("VALIGN", (0, 0), (-1, -1), "TOP"), ("BACKGROUND", (0, 0), (-1, 0), SOFT),
                           ("LEFTPADDING", (0, 0), (-1, -1), 5), ("RIGHTPADDING", (0, 0), (-1, -1), 5),
                           ("TOPPADDING", (0, 0), (-1, -1), 3), ("BOTTOMPADDING", (0, 0), (-1, -1), 3)]))
    return t

W = A4[0] - 34 * mm
s = []
s += [P("Running Vaani on the web", H1),
      P("A request to TTK IT: what we need so staff can use Vaani from a browser, alongside the desktop app · December 2026", SUB)]

s += [P("What this is", H2),
      P("Vaani is a voice assistant for TTK sales and management. Today it runs as a desktop app. We want the same Vaani on a secure "
        "company web page: staff open a link, sign in with their usual company login, and speak or type their question. "
        "It uses the same rules, the same data checks and the same access per person as the desktop app. The desktop app stays as it is.")]

s += [P("How the data is looked after", H2)] + bullets([
    "<b>Read only.</b> Vaani never changes, deletes or writes anything in TTK's systems.",
    "<b>Stays with TTK.</b> The server sits inside TTK (your data centre or the company's own cloud). No sales tables are stored anywhere outside.",
    "<b>Each person sees only their part.</b> Access follows the person's login: a branch manager sees their branch, Finance sees what Finance sees, and so on.",
    "<b>Every question is logged:</b> who asked, what was asked and which data was used.",
    "<b>Only what is needed goes out.</b> The AI service receives the question and the small summary needed to answer it, never whole tables.",
])

s += [P("What we need from IT", H2)]
rows = [["", "What we need", "Details"],
        ["1. A server", "One Linux virtual machine inside TTK.",
         "Pilot size: 4 CPU, 8 GB memory, 50 GB disk, with Docker installed. It needs to reach the AI service over the internet (outgoing HTTPS only). We'll tell you if it needs to grow."],
        ["2. Database access", "A read-only login to the sales database, from that server.",
         "The same read-only access the desktop app uses today (read permission only). The firewall should allow the server to reach the SQL Server port (1433)."],
        ["3. Web address", "A name and a security certificate.",
         "For example vaani.ttkprestige.com, with an HTTPS certificate. For the pilot it can stay on the office network or VPN only."],
        ["4. Company sign-in", "Let Vaani use the login staff already use for email.",
         "Register Vaani as an app in the company single sign-on, with the web address as the return link. Also a list or group showing who is Owner, Finance, branch manager and so on, so each person gets the right access. No new passwords for staff."],
        ["5. AI service account", "A company account in TTK's name, with billing.",
         "Paid per question. Needs Finance approval, with a monthly spending cap. The access key is kept on the server only, in IT's secrets store, and never in code or email."],
        ["6. Voice (optional)", "A voice service account, if we want Vaani's own voice.",
         "Without it, the browser's built-in voice is used. That works, but sounds less natural."],
        ["7. A named contact", "One person in IT we can work with.",
         "For setting up, the yearly certificate renewal and any access changes."]]
s += [table(rows, [W * 0.17, W * 0.27, W * 0.56])]

s += [KeepTogether([P("What we do <u>not</u> need", H2)] + bullets([
    "No write or admin rights on any database.",
    "No changes to existing systems, and nothing installed on staff laptops or phones. A browser is enough.",
    "No outside hosting company and no new third-party sign-ups beyond the AI service account in item 5.",
]))]

s += [KeepTogether([P("Steps once this is in place", H2)] + bullets([
    "<b>Install and test</b> on the internal address, with the Vaani team and IT together.",
    "<b>Pilot</b> with 3 to 5 people for two weeks, checking answers, speed, cost per question and the access rules.",
    "<b>Wider rollout</b> once the pilot is signed off. The desktop app keeps working throughout.",
]))]
s += [Spacer(1, 4), P("Contact: Vaani project team. Please reply with the IT contact name and the expected dates for items 1 to 5.", SM)]

def foot(c, d):
    c.saveState(); c.setFont("Arial", 7.5); c.setFillColor(MUTED)
    c.drawString(17 * mm, 10 * mm, "Vaani · request to TTK IT · web version · December 2026"); c.drawRightString(A4[0] - 17 * mm, 10 * mm, f"Page {d.page}")
    c.restoreState()

SimpleDocTemplate(OUT, pagesize=A4, leftMargin=17 * mm, rightMargin=17 * mm, topMargin=12 * mm, bottomMargin=16 * mm,
                  title="Running Vaani on the web", author="Vaani project").build(s, onFirstPage=foot, onLaterPages=foot)
print(OUT)
