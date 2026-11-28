# Builds docs/Vaani-request-for-Power-BI-team.pdf  (run: uv run --with reportlab python scripts/make-powerbi-request-pdf.py)
from reportlab.lib.pagesizes import A4
from reportlab.lib import colors
from reportlab.lib.units import mm
from reportlab.lib.styles import getSampleStyleSheet, ParagraphStyle
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.platypus import SimpleDocTemplate, Paragraph, Spacer, Table, TableStyle

OUT = "docs/Vaani-request-for-Power-BI-team.pdf"
F = "/System/Library/Fonts/Supplemental/"  # Arial: same look as the other Vaani PDFs
pdfmetrics.registerFont(TTFont("Arial", F + "Arial.ttf")); pdfmetrics.registerFont(TTFont("ArialB", F + "Arial Bold.ttf"))
ss = getSampleStyleSheet()
INK, MUTED, ACCENT, LINE, SOFT = colors.HexColor("#1d2433"), colors.HexColor("#5b6475"), colors.HexColor("#b4532a"), colors.HexColor("#d9dce3"), colors.HexColor("#f5f1ec")
H1 = ParagraphStyle("H1", parent=ss["Title"], fontName="ArialB", fontSize=19, leading=23, textColor=INK, alignment=0, spaceAfter=3)
SUB = ParagraphStyle("SUB", parent=ss["Normal"], fontName="Arial", fontSize=9.8, leading=13.5, textColor=MUTED, spaceAfter=6)
H2 = ParagraphStyle("H2", parent=ss["Heading2"], fontName="ArialB", fontSize=12, leading=15, textColor=ACCENT, spaceBefore=8, spaceAfter=4)
B = ParagraphStyle("B", parent=ss["Normal"], fontName="Arial", fontSize=9.3, leading=13, textColor=INK, spaceAfter=4)
SM = ParagraphStyle("SM", parent=B, fontSize=8.2, leading=11, textColor=MUTED)
CELL = ParagraphStyle("CELL", parent=B, fontSize=8.6, leading=11.6, spaceAfter=0)
CELLB = ParagraphStyle("CELLB", parent=CELL, fontName="ArialB")

def table(rows, widths):
    data = [[Paragraph(str(c), CELLB if i == 0 or j == 1 else CELL) for j, c in enumerate(r)] for i, r in enumerate(rows)]
    t = Table(data, colWidths=widths, repeatRows=1)
    t.setStyle(TableStyle([("GRID", (0, 0), (-1, -1), 0.5, LINE), ("VALIGN", (0, 0), (-1, -1), "TOP"), ("BACKGROUND", (0, 0), (-1, 0), SOFT),
                           ("TOPPADDING", (0, 0), (-1, -1), 4), ("BOTTOMPADDING", (0, 0), (-1, -1), 4), ("LEFTPADDING", (0, 0), (-1, -1), 5)]))
    return t

def footer(c, d):
    c.saveState(); c.setFont("Arial", 7.5); c.setFillColor(MUTED)
    c.drawString(16 * mm, 9 * mm, "Vaani — request for the Power BI team  ·  TTK Prestige AI  ·  28 November 2026")
    c.drawRightString(A4[0] - 16 * mm, 9 * mm, f"Page {d.page}"); c.restoreState()

s = [Paragraph("Request for the Power BI team", H1),
     Paragraph("From the AI team (Vaani, TTK's voice assistant for business numbers). Vaani already reproduces the Sales Dashboards from Bi_Data: "
               "quantity matches to the unit and revenue within 0.1% for FY27. To finish the remaining KPIs exactly as Power BI shows them, we need the items below. "
               "Your answers go straight into Vaani's rules; nothing is guessed.", SUB)]

s += [Paragraph("1. Files (these answer most of section 2 by themselves)", H2)]
s += [table([
    ["#", "Please share", "Why"],
    ["F1", "The Power BI file for Sales Dashboards (.pbix). If that is not possible: an export of all measures with their DAX formulas, and the Power Query steps for the sales table.", "The hand-over PDF summarises the logic; the file holds the exact formula of every KPI."],
    ["F2", "The Target Excel file that Power BI reads from SharePoint (FY27).", "Our closest SQL copy (SalesTargetsFY27) is about 1.1% off the dashboard's target cards."],
    ["F3", "The Budget source: is it dbo.BUDGET_WIP, or an Excel file? If Excel, the file.", "Needed for the 8 'Variance vs Budget' KPIs."],
    ["F4", "Read access for the ai.admin account to the SharePoint folder holding F2 and F3.", "So Vaani picks up monthly updates without anyone emailing files."],
], [10 * mm, 98 * mm, 70 * mm])]

s += [Paragraph("2. Questions (a one-line answer each is enough)", H2)]
s += [table([
    ["#", "Question", "What we see in the data today"],
    ["Q1", "New Gen Sales Quantity / Revenue: which products count as New Gen? (A product flag, a list, a launch date?)", "Named in the KPI list, no definition given."],
    ["Q2", "Sales Revenue (Capped): capped how, and at what limit?", "Named in the KPI list, no definition given."],
    ["Q3", "PY Like-to-Like: same calendar dates last year, or also only the same branches / customers?", "Vaani uses same dates last year; PY cards then match exactly."],
    ["Q4", "ZCR3 credit notes are excluded. Are they genuine returns or claims that should reduce sales? (Finance to confirm.)", "Excluding them adds about Rs 10.6 Cr revenue (0.46%) and 1.4% units this FY."],
    ["Q5", "Domestic revenue uses BasicPrice instead of GrossSalesRevenue. What pricing conditions sit between the two?", "BasicPrice is higher by about Rs 13 Cr (0.58%) this FY."],
    ["Q6", "Customers with a blank Channel on export orders: does Power BI put them under Exports?", "52 lines, Rs 0.25 Cr; mapping them to Exports makes the Exports card match."],
    ["Q7", "Customer channel history: when a customer changes channel, should last year's figures move with it?", "The customer master keeps only the current channel; AD and ARD differ by 0.2%."],
    ["Q8", "In the target data, which Channel number (1 to 20) is which channel?", "Without this, targets by channel cannot be shown."],
    ["Q9", "What do ARD, AD, OLFS RC, OLFS-NC, CPC and Rural stand for?", "So Vaani can explain channels in plain words to managers."],
], [10 * mm, 98 * mm, 70 * mm])]

s += [Paragraph("3. How to reply", H2),
      Paragraph("Reply to ai.admin@ttkprestige.com with the files and the answers numbered as above (F1–F4, Q1–Q9). Partial answers are welcome; "
                "each one unlocks part of the work. If a call is easier, 20 minutes with someone who maintains the Sales Dashboards would cover everything.", B),
      Paragraph("What happens next: each answer is built into Vaani, checked against your dashboard numbers card by card, and added to Vaani's test set. "
                "Vaani only reads Bi_Data (read-only account) and never changes data.", SM)]

SimpleDocTemplate(OUT, pagesize=A4, leftMargin=16 * mm, rightMargin=16 * mm, topMargin=14 * mm, bottomMargin=15 * mm,
                  title="Vaani — request for the Power BI team", author="TTK Prestige AI").build(s, onFirstPage=footer, onLaterPages=footer)
print("wrote", OUT)
