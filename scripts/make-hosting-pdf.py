# Builds docs/Vaani-private-model-hosting.pdf  (run: uv run --with reportlab python scripts/make-hosting-pdf.py)
from reportlab.lib.pagesizes import A4
from reportlab.lib import colors
from reportlab.lib.units import mm
from reportlab.lib.styles import getSampleStyleSheet, ParagraphStyle
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.lib.fonts import addMapping
from reportlab.platypus import SimpleDocTemplate, Paragraph, Spacer, Table, TableStyle, PageBreak, KeepTogether

OUT = "docs/Vaani-private-model-hosting.pdf"
# Arial has the rupee sign; the built-in Helvetica does not.
F = "/System/Library/Fonts/Supplemental/"
pdfmetrics.registerFont(TTFont("Arial", F + "Arial.ttf")); pdfmetrics.registerFont(TTFont("ArialB", F + "Arial Bold.ttf"))
addMapping("Arial", 0, 0, "Arial"); addMapping("Arial", 1, 0, "ArialB"); addMapping("Arial", 0, 1, "Arial"); addMapping("Arial", 1, 1, "ArialB")
ss = getSampleStyleSheet()
INK, MUTED, ACCENT, LINE, SOFT = colors.HexColor("#1d2433"), colors.HexColor("#5b6475"), colors.HexColor("#b4532a"), colors.HexColor("#d9dce3"), colors.HexColor("#f5f1ec")
H1 = ParagraphStyle("H1", parent=ss["Title"], fontName="ArialB", fontSize=21, leading=26, textColor=INK, alignment=0, spaceAfter=4)
SUB = ParagraphStyle("SUB", parent=ss["Normal"], fontName="Arial", fontSize=10.5, leading=15, textColor=MUTED, spaceAfter=10)
H2 = ParagraphStyle("H2", parent=ss["Heading2"], fontName="ArialB", fontSize=13.5, leading=18, textColor=ACCENT, spaceBefore=12, spaceAfter=5)
B = ParagraphStyle("B", parent=ss["Normal"], fontName="Arial", fontSize=10, leading=14.5, textColor=INK, spaceAfter=5)
SM = ParagraphStyle("SM", parent=B, fontSize=8.5, leading=12, textColor=MUTED)
CODE = ParagraphStyle("CODE", parent=B, fontName="Courier", fontSize=8.3, leading=11.5, backColor=SOFT, borderPadding=6, spaceBefore=4, spaceAfter=8)
CELL = ParagraphStyle("CELL", parent=B, fontSize=9, leading=12.5, spaceAfter=0)
CELLB = ParagraphStyle("CELLB", parent=CELL, fontName="ArialB")

def bullets(items): return [Paragraph(f"•&nbsp;&nbsp;{t}", ParagraphStyle("BL", parent=B, leftIndent=12, firstLineIndent=-9)) for t in items]
def table(rows, widths, head=True):
    data = [[Paragraph(str(c), CELLB if (head and i == 0) or j == 0 else CELL) for j, c in enumerate(r)] for i, r in enumerate(rows)]
    t = Table(data, colWidths=widths, repeatRows=1 if head else 0)
    st = [("GRID", (0, 0), (-1, -1), 0.5, LINE), ("VALIGN", (0, 0), (-1, -1), "TOP"), ("TOPPADDING", (0, 0), (-1, -1), 5), ("BOTTOMPADDING", (0, 0), (-1, -1), 5), ("LEFTPADDING", (0, 0), (-1, -1), 6)]
    if head: st.append(("BACKGROUND", (0, 0), (-1, 0), SOFT))
    t.setStyle(TableStyle(st)); return t

def footer(c, d):
    c.saveState(); c.setFont("Arial", 8); c.setFillColor(MUTED)
    c.drawString(18 * mm, 10 * mm, "Vaani — private model hosting plan  ·  TTK Prestige  ·  27 November 2026")
    c.drawRightString(A4[0] - 18 * mm, 10 * mm, f"Page {d.page}"); c.restoreState()

s = []
s += [Paragraph("Vaani on TTK's own AI model", H1),
      Paragraph("What to rent, how to set it up, and how we will judge it. For the buyer and for whoever sets up the server.", SUB)]

s += [Paragraph("1. The short answer", H2)]
s += bullets([
    "<b>Yes, renting is the right move for now.</b> Buying a GPU server costs lakhs before we even know which model is good enough. Renting by the hour lets us test properly for a few thousand rupees.",
    "<b>It must be a GPU cloud server, not normal web hosting.</b> Website hosting (GoDaddy, Hostinger, a normal VPS) cannot run an AI model. Ask for a server with an <b>NVIDIA GPU</b>.",
    "<b>Rent in India.</b> Vaani sends business numbers (sales, stock, targets) to the model. Keeping the server in an Indian data centre keeps that data in the country.",
    "<b>Pay per hour and switch it off after testing.</b> The meter runs only while the server is on.",
    "<b>One update to the earlier plan:</b> I first named Qwen 2.5 14B. Its newer version, <b>Qwen 3</b>, is better at using tools, so we test Qwen 3 instead, at two sizes.",
])

s += [Paragraph("2. Exactly what to rent", H2)]
s += [table([
    ["Item", "What to ask for", "Why"],
    ["Provider", "E2E Networks (Indian, Mumbai / Delhi data centres). Alternatives: Yotta, AceCloud, Cyfuture.", "Indian company and data centres, per-hour billing, lowest listed price."],
    ["GPU", "<b>1 × NVIDIA L40S, 48 GB</b>", "Runs both the 14B and the 32B model. A cheaper L4 (24 GB) only fits the 14B."],
    ["Processor / memory", "16 or more vCPU, 64 GB or more RAM (E2E's L40S plan comes with more)", "Enough for the model server."],
    ["Disk", "250 GB SSD", "The models take about 30 to 70 GB."],
    ["Operating system", "Ubuntu 22.04 or 24.04 with NVIDIA drivers and CUDA already installed (pick the provider's GPU / CUDA image)", "Saves a day of setup."],
    ["Network", "Fixed public IP address", "So Vaani can always find the server."],
    ["Billing", "On demand, per hour (not monthly) for the test", "Switch off when not testing."],
], [30 * mm, 78 * mm, 66 * mm])]
s += [Spacer(1, 4), Paragraph("Listed price (checked 27 Nov 2026, before GST; confirm on the provider's page): E2E L40S about Rs 102 per hour, L4 about Rs 49 per hour. Other Indian providers list the L40S at Rs 102 to Rs 128 per hour.", SM)]

s += [Paragraph("3. What it will cost", H2)]
s += [table([
    ["How we use it", "Hours", "Approx. cost (L40S, before GST)"],
    ["Setup + first full test (one working day)", "8", "about Rs 820"],
    ["Two weeks of testing, 8 hours a day, switched off at night", "80", "about Rs 8,200"],
    ["A full month, 8 hours a day on working days", "≈170", "about Rs 17,000"],
    ["Left on 24 × 7 for a month (avoid during testing)", "730", "about Rs 74,000"],
], [92 * mm, 22 * mm, 60 * mm])]
s += [Spacer(1, 3), Paragraph("For comparison, buying one L40S server outright typically costs several lakh rupees plus power, cooling and upkeep.", SM)]

s += [Paragraph("4. What we install on it", H2)]
s += [Paragraph("The program that runs the model is <b>vLLM</b>. It is the standard for serving a model to many people at once, and Vaani already speaks its language (the same one it uses for Ollama on the Mac). We test two models from the same family:", B)]
s += [table([
    ["Model", "Size on disk", "Role in the test"],
    ["Qwen3-32B (FP8)", "about 33 GB", "<b>The main candidate.</b> Smart enough to have a real chance of matching Claude on our questions."],
    ["Qwen3-14B", "about 30 GB", "The lighter option. If it passes, the final in-house server can be much cheaper."],
], [42 * mm, 30 * mm, 102 * mm])]
s += [Spacer(1, 4), Paragraph("Setup commands for whoever installs it (one model at a time on one GPU):", B)]
s += [Paragraph("pip install -U vllm<br/>"
                "vllm serve Qwen/Qwen3-32B-FP8 --port 8000 --max-model-len 32768 \\<br/>"
                "&nbsp;&nbsp;--enable-auto-tool-choice --tool-call-parser hermes \\<br/>"
                "&nbsp;&nbsp;--gpu-memory-utilization 0.92 --api-key &lt;make-a-long-random-key&gt;<br/><br/>"
                "# for the lighter model, stop the first and run:<br/>"
                "vllm serve Qwen/Qwen3-14B --port 8000 --max-model-len 32768 \\<br/>"
                "&nbsp;&nbsp;--enable-auto-tool-choice --tool-call-parser hermes --api-key &lt;same-key&gt;<br/><br/>"
                "# check it works (should list the model):<br/>"
                "curl http://&lt;server-ip&gt;:8000/v1/models -H \"Authorization: Bearer &lt;key&gt;\"", CODE)]
s += [Paragraph("Keep vLLM running as a service so it restarts if the server reboots. Vaani switches off Qwen 3's \"thinking\" mode itself, for speed.", SM)]

s += [Paragraph("5. Security rules for the server", H2)]
s += bullets([
    "<b>Firewall:</b> open port 8000 only to TTK's office internet address and the Vaani test Mac. Close everything else except SSH for the admin.",
    "<b>Key:</b> vLLM must be started with an API key (above). Without it, anyone who finds the address could use the model.",
    "<b>No prompt logging:</b> leave vLLM's request logging off, so questions and numbers are not written to disk.",
    "<b>What goes to the server:</b> the person's question and the short results Vaani's tools return (totals, rankings, lists). The database itself never leaves TTK, and Vaani's key rules (Chennai sees only Chennai) still run on TTK's side.",
    "<b>Paperwork:</b> ask the provider for their data protection agreement and confirm the data centre is in India.",
    "<b>When testing ends:</b> delete the server and its disk, not just switch it off.",
])

s += [Paragraph("6. What to send me once it is running", H2)]
s += [table([
    ["What", "Example", "How to send"],
    ["Server address", "http://203.0.113.10:8000", "In chat is fine."],
    ["Model name loaded", "Qwen/Qwen3-32B-FP8", "In chat is fine."],
    ["API key", "a long random string", "<b>Not in chat.</b> Type it yourself into Vaani's Settings box (like the ElevenLabs key); it is stored encrypted on the Mac."],
], [36 * mm, 56 * mm, 82 * mm])]

s += [Paragraph("7. How we will judge it", H2)]
s += [Paragraph("The same 12 real questions every model gets: finance, branch, sales head, supply, service and owner roles, including Hindi, out-of-scope requests and the two-Nehas case. Each answer is checked against the live database. Results so far:", B)]
s += [table([
    ["Model", "Passed", "Right data source", "Safe refusals", "Typical answer time"],
    ["Claude (today's Vaani brain)", "<b>12 of 12</b>", "100%", "100%", "about 18 s"],
    ["Llama 3.1 8B on the Mac (small, free)", "4 of 12", "42%", "100%", "about 35 s"],
    ["Qwen3-14B on the rented server", "to test", "", "", ""],
    ["Qwen3-32B on the rented server", "to test", "", "", ""],
], [56 * mm, 24 * mm, 32 * mm, 28 * mm, 34 * mm])]
s += [Spacer(1, 5), Paragraph("<b>Pass mark for going in-house:</b> at least 10 of 12 correct, every refusal correct (no exceptions), and answers in under about 10 seconds. If a model passes, the final step is to buy or lease the same GPU for TTK's own data centre and point Vaani at it, with no change to the app.", B)]

s += [Paragraph("8. Order of work", H2)]
s += bullets([
    "<b>Day 1 (you):</b> rent the L40S server at E2E (or similar), India region, per-hour billing, Ubuntu with CUDA image.",
    "<b>Day 1 (IT or the provider's support):</b> install vLLM, start Qwen3-32B with an API key, set the firewall.",
    "<b>Day 1 (you):</b> send me the address and model name; type the key into Vaani Settings.",
    "<b>Day 1–2 (me):</b> run the 12-question test on Qwen3-32B, then Qwen3-14B, and send you the side-by-side scores.",
    "<b>Then:</b> switch the server off between test sessions; delete it when we decide.",
])
s += [Spacer(1, 8), Paragraph("Prices and model versions change quickly. Newer Qwen versions may be out when you rent; the setup above works the same for them, and we would test the newest one too.", SM)]

SimpleDocTemplate(OUT, pagesize=A4, leftMargin=18 * mm, rightMargin=18 * mm, topMargin=16 * mm, bottomMargin=18 * mm,
                  title="Vaani — private model hosting plan", author="TTK Prestige AI").build(s, onFirstPage=footer, onLaterPages=footer)
print("wrote", OUT)
