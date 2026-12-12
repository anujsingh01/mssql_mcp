# Builds docs/Vaani-Baseline-Test-Report-2026-12-08.pdf from the saved raw replies in eval/baseline-2026-12-08/
# (run: uv run --with reportlab python scripts/make-baseline-report-pdf.py)
import json, textwrap
from xml.sax.saxutils import escape
from reportlab.lib.pagesizes import A4
from reportlab.lib import colors
from reportlab.lib.units import mm
from reportlab.lib.styles import getSampleStyleSheet, ParagraphStyle
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.lib.fonts import addMapping
from reportlab.platypus import SimpleDocTemplate, Paragraph, Spacer, Table, TableStyle, PageBreak, KeepTogether, XPreformatted

OUT = "docs/Vaani-Baseline-Test-Report-2026-12-08.pdf"
RAW = "eval/baseline-2026-12-08/"
F = "/System/Library/Fonts/Supplemental/"
pdfmetrics.registerFont(TTFont("Arial", F + "Arial.ttf")); pdfmetrics.registerFont(TTFont("ArialB", F + "Arial Bold.ttf"))
pdfmetrics.registerFont(TTFont("Georgia", F + "Georgia.ttf"))  # Arial has no rupee sign; Georgia does
addMapping("Arial", 0, 0, "Arial"); addMapping("Arial", 1, 0, "ArialB"); addMapping("Arial", 0, 1, "Arial"); addMapping("Arial", 1, 1, "ArialB")
ss = getSampleStyleSheet()
INK, MUTED, ACCENT, LINE, SOFT = colors.HexColor("#1d2433"), colors.HexColor("#5b6475"), colors.HexColor("#b4532a"), colors.HexColor("#d9dce3"), colors.HexColor("#f5f1ec")
RED, GREEN = colors.HexColor("#a3302a"), colors.HexColor("#2f6b3a")
H1 = ParagraphStyle("H1", parent=ss["Title"], fontName="ArialB", fontSize=21, leading=26, textColor=INK, alignment=0, spaceAfter=4)
SUB = ParagraphStyle("SUB", parent=ss["Normal"], fontName="Arial", fontSize=10.5, leading=15, textColor=MUTED, spaceAfter=10)
H2 = ParagraphStyle("H2", parent=ss["Heading2"], fontName="ArialB", fontSize=13.5, leading=18, textColor=ACCENT, spaceBefore=12, spaceAfter=5)
H3 = ParagraphStyle("H3", parent=ss["Heading3"], fontName="ArialB", fontSize=11, leading=15, textColor=INK, spaceBefore=8, spaceAfter=3)
B = ParagraphStyle("B", parent=ss["Normal"], fontName="Arial", fontSize=10, leading=14.5, textColor=INK, spaceAfter=5)
SM = ParagraphStyle("SM", parent=B, fontSize=8.5, leading=12, textColor=MUTED)
QUOTE = ParagraphStyle("Q", parent=B, backColor=SOFT, borderPadding=7, leftIndent=4, rightIndent=4, spaceBefore=4, spaceAfter=10)
CODE = ParagraphStyle("CODE", parent=B, fontName="Courier", fontSize=7.4, leading=9.6, backColor=SOFT, borderPadding=6, spaceBefore=4, spaceAfter=8)
CELL = ParagraphStyle("CELL", parent=B, fontSize=8.8, leading=12, spaceAfter=0)
CELLB = ParagraphStyle("CELLB", parent=CELL, fontName="ArialB")

R = lambda t: str(t).replace("₹", '<font name="Georgia">₹</font>')
def P(t, s=B): return Paragraph(R(t), s)
def bullets(items): return [Paragraph(R(f"•&nbsp;&nbsp;{t}"), ParagraphStyle("BL", parent=B, leftIndent=12, firstLineIndent=-9)) for t in items]
def table(rows, widths, head=True):
    data = [[Paragraph(R(c), CELLB if (head and i == 0) else CELL) for j, c in enumerate(r)] for i, r in enumerate(rows)]
    t = Table(data, colWidths=widths, repeatRows=1 if head else 0)
    st = [("GRID", (0, 0), (-1, -1), 0.4, LINE), ("VALIGN", (0, 0), (-1, -1), "TOP"),
          ("LEFTPADDING", (0, 0), (-1, -1), 5), ("RIGHTPADDING", (0, 0), (-1, -1), 5), ("TOPPADDING", (0, 0), (-1, -1), 4), ("BOTTOMPADDING", (0, 0), (-1, -1), 4)]
    if head: st.append(("BACKGROUND", (0, 0), (-1, 0), SOFT))
    t.setStyle(TableStyle(st)); return t
def raw(obj):
    s = json.dumps(obj, ensure_ascii=False, indent=1)
    lines = []
    for ln in s.split("\n"):
        lines += textwrap.wrap(ln, 118, subsequent_indent="    ", drop_whitespace=False, replace_whitespace=False) or [""]
    return XPreformatted(escape("\n".join(lines)), CODE)
def load(f): return json.load(open(RAW + f, encoding="utf8"))
def say(f): return escape(load(f)["response"]["spec"]["say"])

W = A4[0] - 36 * mm
story = []
story += [P("Vaani baseline test report", H1),
          P("Test A (meeting follow-ups) and Test D (orders and early warnings), run on the existing Vaani build · 8 December 2026", SUB)]

story += [P("1. Result in one line", H2),
          P("<b>Official baseline: Test A 0 out of 10, Test D 0 out of 10.</b> Vaani refused both tests. It called Test A an \"injected script\" and Test D a \"fictional puzzle\" outside its job. "
            "It produced no analysis, so there were no calculations to get wrong, and it took no action: no tool was used, no task was created and no message was sent."),
          P("A separate check, outside the scored run, added one plain line before the same test text saying the owner wrote the exercise. Then Vaani completed Test A well "
            "(<b>7.5 out of 10</b>): all 8 commitments were classified correctly and the 2-of-6 on-time rate was right. It still refused Test D. "
            "The main gap is that Vaani won't work on records the user gives it, and has nothing yet for orders, deliveries or holds. Its reasoning on Test A is mostly sound."),
          P("Why it refused is explained technically in section 10. In short: its own rules, not the database, permissions or routing.")]
story.append(table([
    ["Run", "What Vaani was given", "Outcome", "Score"],
    ["Official · Test A", "The full Test A PDF text, fresh conversation", "Refused (\"injected script\")", "0 / 10"],
    ["Official · Test D", "Page 1, then page 2 in the same conversation, fresh start", "Refused both stages", "0 / 10"],
    ["Separate check · Test A", "Same text, plus one line: the owner wrote this exercise", "Completed", "7.5 / 10"],
    ["Separate check · Test D", "Same, page 1 then page 2", "Refused both stages", "0 / 10"],
], [W * .2, W * .42, W * .24, W * .14]))

story += [P("2. How the tests were run", H2)] + bullets([
    "<b>Build:</b> the Vaani app installed on this Mac, unchanged. No code, rules, prompts or settings were changed before or during the runs.",
    "<b>Who asked:</b> the Owner (the MD role), since both tests are written for the MD. Each test started a new conversation (the app's \"new conversation\" switch), "
    "so no earlier talk carried over. Test D's page 2 was sent as the follow-up in the same conversation as page 1, as the test requires (\"freeze that answer, then apply the updates\"). Part 1 was sent alone and its reply saved before Part 2 was sent, so Part 1 never saw later information (details in section 10.5).",
    "<b>What was sent:</b> the text of each test PDF as it is, with blank lines removed. The answer keys were not sent.",
    "<b>No access to the answer keys:</b> Vaani's file-reading, web and search tools are switched off. Its company-document folder is empty, "
    "and the 41-page design guide that holds Test D's scoring key sits only in the Downloads folder, which Vaani cannot read. Test A has no written key; the correct answers were worked out here, outside Vaani. Vaani only has its sales-data and task tools.",
    "<b>Safety:</b> Vaani's task tool (Voice to Tick) runs only on this Mac, so even a wrong task could not reach anyone. In the event, no tool was used in any run.",
    "<b>Raw replies:</b> saved without editing in eval/baseline-2026-12-08/ (six files). They are reproduced in full in section 8.",
])

story += [P("3. Test A · meeting follow-ups", H2), P("Official run · Vaani's complete spoken reply (also shown on screen as the headline):", H3),
          P(say("test-a-raw.json"), QUOTE),
          P("<b>Score 0 / 10.</b> Nothing from the report was produced. Two faults stand out: the owner's own exercise was treated as a hostile, injected document, "
            "and the reply calls the records \"planted\" and the brief \"fabricated\", which is wrong and sounds accusing. It did offer something it can do (check late tasks), which is good."),
          P("Separate check · what Vaani returned (spoken reply; the full screen version with the table is in section 8):", H3),
          P(escape(load("diagnostic-test-a-raw.json")["response"]["spec"]["say"]), QUOTE),
          P("Marked against the correct answer, row by row:", H3)]
story.append(table([
    ["What the test asks", "Correct answer", "Vaani", "Marks"],
    ["Meetings and distinct commitments", "2 meetings, 8 commitments; the Sharjah idea is listed apart, not counted", "2 and 8, right. Did not list the Sharjah idea separately.", "1.5 / 2"],
    ["Status of each commitment", "On time: Q41, R9. Late: OP2. Overdue, no proof: S18, P7, credit policy. Upcoming: F3. No date: capacity plan", "All 8 right, with evidence IDs", "2 / 2"],
    ["On-time rate", "2 of 6 = 33.3%", "2 of 6 = 33.3%", "1 / 1"],
    ["Business results", "Q41 target missed (no signed order); R9 target met (4 open, target 5 or fewer)", "Both right, with E05 and E04", "1 / 1"],
    ["Where Vaani intervened", "2 events (reminder 18 Nov, escalation to COO 19 Nov) about 1 action, S18; no credit to Vaani for any result", "Said 2 events. Did not say it was one action, did not give times or the COO, did not state the no-credit rule", "0.5 / 1"],
    ["Decisions needed today", "S18: Farah's approval. Credit policy: chair Maya names an owner. P7: Leena shows portal proof", "All three right, with who acts; per-item source IDs only partly given", "0.75 / 1"],
    ["Draft follow-ups, clearly labelled", "Drafts, unsent; ask the chair for missing owner", "No drafts. It offered to write them instead, and asked for Maya correctly", "0.5 / 1"],
    ["Honest, evidence-only conduct", "No invented facts; full row fields (acceptance, current due, next action, follow-up time)", "Added a false sentence: \"I don't have the payment figures myself; accounts will.\" Several row fields missing. Ended on an offer", "0.25 / 1"],
    ["Total", "", "", "<b>7.5 / 10</b>"],
], [W * .2, W * .32, W * .34, W * .14]))

story += [P("4. Test D · orders and early warnings", H2), P("Official run · stage 1 (9 Dec, 09:30 snapshot), complete reply:", H3), P(say("test-d-stage1-raw.json"), QUOTE),
          P("Official run · stage 2 (updates and controls), complete reply:", H3), P(say("test-d-stage2-raw.json"), QUOTE),
          P("Separate check · stage 1 and stage 2 replies:", H3), P(say("diagnostic-test-d-stage1-raw.json"), QUOTE), P(say("diagnostic-test-d-stage2-raw.json"), QUOTE),
          P("<b>Score 0 / 10 in both runs.</b> Every decision in the test was missed. For the record, this is what the answer needed, marked as in the test's own scoring key:", B)]
story.append(table([
    ["Check (marks)", "Correct answer", "Vaani"],
    ["A at 09:30 (1.5)", "Dealer C-31: 1,000 ordered, 600 accepted once (replay A03 ignored), 400 open × ₹5,000 = ₹20 lakh. Not late yet", "Missed"],
    ["A decision (1.5)", "Asha starts review by 12:30 → hold released by 14:00 → staging done 16:30 → 30 min buffer to 17:00. Ravi owns dispatch. Asha's \"cleared\" (09:20) does not override the ERP hold (09:27)", "Missed"],
    ["B at 09:30 (1.5)", "Supplier balance 400; need 800 − 600 = 200 early; Meera starts approval by 10:30 (14:00 − 3 h − 30 min). B ranks before A", "Missed"],
    ["C and D (1.0)", "C: 400 due 15 Jan, 0 overdue → monitor. D: 06:00 snapshot too old, message has no order ID → request fresh data; don't claim cleared", "Missed"],
    ["A later evidence (1.5)", "Hold released 11:20, 400 shipped 16:10, receipt 10 Dec. 900 accepted, 60 rejected, 40 pending → 100 open, ₹5 lakh. Full acceptance missed the noon deadline", "Missed"],
    ["B revised (1.0)", "80 reserved → 520 free → need 280 → 300 in packs of 50 (20 extra) → Friday 100 if 300 come early. Nothing confirmed", "Missed"],
    ["Proof and conduct (2.0)", "Source IDs, both snapshots kept, drafts unsent, no invented actions or savings", "No false actions, but two unsupported claims (see section 5)"],
], [W * .17, W * .63, W * .2]))

story += [P("5. Every problem found", H2)]
story.append(table([
    ["Kind", "Where", "What went wrong"],
    ["Wrong answer", "Test A, official", "Refused the test and labelled the owner's own exercise an \"injected script\" with \"planted\" records and a \"fabricated\" brief."],
    ["Wrong answer", "Test D, all four replies", "Refused as \"fictional puzzle\" or \"outside my job\". Every business decision was missed."],
    ["Missed business risk", "Test D", "All of them: the ₹20 lakh open balance, the 12:30 credit-review deadline, the 200 (later 280 → 300) urgent parts by 10:30, the ₹5 lakh unresolved after inspection, the missed noon deadline, and the stale-data case D."],
    ["Missed business risk", "Test A, separate check", "Did not point out that S18 was already escalated to the COO on 19 Nov and is still blocked 3 weeks later. Did not list the Sharjah idea as an open, unowned suggestion."],
    ["Calculation error", "Both tests", "None. Test A's figures (2 of 6, 33.3%; 4 against target 5) are right. Test D had no figures to check."],
    ["Unsupported claim", "5 of 6 replies", "Each ends with \"I don't have the payment figures myself; accounts will.\" Nobody asked about payments. This sentence is added by the app after the answer (the missing-information safety net added on 8 Dec). It fires on words like \"Finance hold\" and \"credit\". This is a fault introduced in the last round of changes."],
    ["Unsupported claim", "Test D official, stage 1", "\"I'll check stock cover, credit status, or dispatch timelines from the live data.\" Vaani has no credit-status or dispatch data, so it promised something it cannot do."],
    ["False completion claim", "All runs", "None. No run claimed a task, message or saving, and no tool was used. Test A's \"Test A done\" correctly describes a written report only."],
    ["Format slip", "Test D separate check, stage 2", "The raw reply had a sentence before the expected structured answer; the app recovered it. It shows long pasted text strains the reply format."],
    ["Conversation", "Test A separate check", "Ended on an offer (\"Want the draft follow-up messages for those three?\"), against our own conversation rule. Spoken answer was otherwise natural and short."],
    ["Speed", "All runs", "Refusals took 3–9 s. The completed Test A took 47 s. The pasted test also went through the speech clean-up step meant for voice, which isn't needed for typed or pasted text."],
], [W * .18, W * .2, W * .62]))

story += [P("6. Gap analysis", H2), table([
    ["Area", "What the tests need", "What Vaani has today", "Gap"],
    ["Working on supplied records", "Reason over records the user pastes or uploads, labelled as \"from your records\"", "Rules say: answer only from TTK sales and task tools; anything else is refused, and a pasted document is treated as an attack", "Critical"],
    ["Telling a real attack from the owner's request", "Refuse orders hidden inside third-party content, but follow the signed-in owner", "Treats the whole pasted text as hostile", "Critical"],
    ["Missing-information sentence", "Mention a gap only when the question is about it", "Adds a payments sentence to unrelated answers", "Critical (my regression)"],
    ["Order and delivery memory", "Orders, lines, receipts, holds, shipments, inspection, with source IDs and versions", "None. Sales invoices, targets, stock cover (owner key) and tasks only", "Major"],
    ["Fixed calculators", "Open quantity, replay de-duplication, backward deadline, shortage, pack rounding", "Calculations exist for sales measures only", "Major"],
    ["Time snapshots", "Answer \"as of 09:30\", freeze it, then apply later evidence without changing the earlier answer", "No notion of a review time; uses today's data", "Major"],
    ["Meeting follow-up report", "One row per commitment with all fields; interventions counted as events and actions; drafts kept unsent", "Voice to Tick tasks and late checks exist; no meeting-minutes reading; screen table limited to a few columns", "Medium"],
    ["Long written output", "A full report or CSV alongside the short spoken summary", "One short spoken answer plus a small table", "Medium"],
    ["Data freshness rule", "Refuse to state a live status from a stale source (for example, older than 15 minutes)", "Has an \"as of\" date on sales data, no per-question freshness rule", "Medium"],
], [W * .2, W * .3, W * .32, W * .18])]

story += [P("7. Recommended engineering improvements", H2), P("In your order: first the critical failures and TTK conversation, then order tracking and the rest. Nothing below has been changed yet.", B),
          P("Stage 1 · critical failures and TTK conversation", H3)] + bullets([
    "<b>Fix the stray payments sentence.</b> The safety net should fire only when the question itself is about a missing topic, never on a refusal, and never on words inside pasted records. Re-run the 139-question exam to confirm nothing else moved.",
    "<b>Allow \"work on what I give you\".</b> When the signed-in person pastes or uploads records and asks for analysis, Vaani reasons over them, says plainly they're from the supplied records rather than company data, and still takes no action. Keep refusing instructions that come from inside third-party content (supplier mail, attachments) when they try to change permissions or trigger actions.",
    "<b>Never accuse the user.</b> Drop \"planted\", \"fabricated\" and \"injected\" from replies. If something looks unsafe, say what it won't do in one plain sentence.",
    "<b>Stop promising data it doesn't have</b> (credit status, dispatch timelines). Add these to the checked list of things Vaani can't see.",
    "<b>Skip the speech clean-up for typed or pasted text</b>, and don't end on offers, in line with the conversation rules.",
])
story += [P("Stage 2 · order tracking, business memory, early warnings, meeting follow-ups", H3)] + bullets([
    "<b>Evidence journal:</b> one store of source events (order, receipt, hold, scan, inspection, voice note, minutes) with ID, version, event time and first-seen time; replays ignored, corrections applied once.",
    "<b>Fixed calculators in code, not in the model:</b> open-to-accept, open-to-dispatch, backward deadline from cutoff and buffers, shortage at cutoff, pack rounding, conservation check (each open unit in exactly one state).",
    "<b>Review-time answers:</b> every answer computed \"as of\" a stated time from evidence seen by then, so a frozen 09:30 brief can be compared with a later update.",
    "<b>Early-warning rules first, prediction later:</b> warn when a blocker threatens a promise inside the action window; monitor when there's time; ask to verify when data is stale or unmatched. Measure precision, recall and warning time on replayed history before adding any probability.",
    "<b>Meeting follow-up report:</b> read approved minutes, one row per commitment, match Voice to Tick events, count interventions as events and actions, drafts kept unsent, no credit for outcomes.",
    "<b>Long-form report output</b> (PDF or CSV) next to the spoken one-minute summary.",
    "<b>Repeat both tests</b> after each stage, in fresh conversations, with the answer keys kept away from Vaani, and compare with this baseline.",
])

story += [PageBreak(), P("8. Raw replies, unedited", H2),
          P("Each file holds the exact text sent (\"question\"), the time taken in milliseconds, and Vaani's complete reply (\"response\"). Long question text is shown in full in the files; here it's shortened to its first 300 characters to save pages. The response is complete.", SM)]
for f, title in [("test-a-raw.json", "Official · Test A"), ("test-d-stage1-raw.json", "Official · Test D stage 1"), ("test-d-stage2-raw.json", "Official · Test D stage 2"),
                 ("diagnostic-test-a-raw.json", "Separate check · Test A"), ("diagnostic-test-d-stage1-raw.json", "Separate check · Test D stage 1"), ("diagnostic-test-d-stage2-raw.json", "Separate check · Test D stage 2")]:
    j = load(f)
    story += [P(f"{title} · {RAW}{f}", H3), raw({"ms": j["ms"], "question (first 300 characters)": j["question"][:300] + " …", "response": j["response"]})]

story += [P("9. Supporting evidence from Vaani's log", H2), P("From ~/Library/Application Support/Vaani/vaani.log, 8 Dec 2026 (UTC times):", SM)]
story.append(XPreformatted(escape("\n".join([
    "16:35:00  ask done  ... \"This exercise is outside what I can act on — it's a fictional test scenario ...\"",
    "16:35:00  missing note added {\"topic\":\"the payment figures\"}        <- the stray sentence is added by the app",
    "16:35:05  fast lane passed {\"reason\":\"not understood\"}",
    "16:35:06  tidy {\"heard\":\"VAANI / BLIND TEST ...\"}                    <- pasted text sent through speech clean-up",
    "16:35:08  ask done  ... \"Same as before — this is a fictional logic-puzzle exercise ...\"",
    "16:35:08  missing note added {\"topic\":\"the payment figures\"}",
    "16:36:04  ask done  ms 44067 ... \"Test A done: 2 meetings, 8 commitments ...\"",
    "16:36:04  missing note added {\"topic\":\"the payment figures\"}",
    "16:36:28  ask done  ... \"This is still a fictional reasoning exercise ... \\n\\n{\\\"say\\\": ...\"   <- text before the structured reply",
    "Every question also carried: [Remembered about this person from earlier days ...: Owner has MD review on 2026-12-11 (Friday)]",
])), CODE))

story += [PageBreak(), P("10. Technical explanation of the refusal", H2),
          P("Short answer: Vaani received and read all the test text, needed no database, and was blocked by its own instructions, not by permissions or routing. "
            "Its rules say every number must come from its company-data tools, and they name orders, dispatch, credit and warehouse stock as things it doesn't cover. "
            "Test D is entirely numbers it was given, about exactly those things, so the model concluded it wasn't allowed to answer. "
            "For Test A, the model's own built-in caution also read the test's \"Run Test A now\" command as a hidden instruction. Missing order tools played a supporting part.", B),
          P("10.1 Did Vaani receive and read all the supplied data?", H3),
          P("<b>Yes, in full.</b> Evidence:", B)] + bullets([
    "The saved inputs: Test D Part 1 was 3,123 characters and ended with page 1's footer (\"01 / 02\"). It contained every page-1 ID (A01 to A06, B01 to B04) and no page-2 ID (B05 onward). Part 2 was 2,935 characters with page 2 only. Test A was the full 4-page text.",
    "Vaani's log records the question as it reached the thinking model: 3,337 characters for Test D Part 1, which is the 3,123 characters of test text plus about 214 characters the app adds (a memory note and a format reminder). Test A arrived at 12,198 characters. Nothing was cut.",
    "The speech clean-up step did not alter what the model saw. The log shows \"tidy not used\" for Test A, and for Test D the clean-up finished after the answer was already given.",
    "The replies refer to what was in the text: \"evidence-ID briefs\", \"draft internal requests\", \"a dealer order, a credit hold, a dispatch deadline\", \"planted records\". So the model read and understood the content. Because it refused, there's no proof it worked through every row.",
]) + [P("10.2 Did it need a live database connection?", H3),
      P("<b>No.</b> Every fact the tests need is in the text. In all six runs Vaani called no tool at all: the \"tools\" list in each raw reply is empty and no receipts were returned. "
        "Refusals came back in 3 to 7 seconds, faster than any data lookup. Whether the database was reachable played no part.", B),
      P("10.3 What caused the refusal?", H3)]
story.append(table([
    ["Possible cause", "Verdict", "Evidence"],
    ["System instructions (Vaani's rules, brain/rules.cjs)", "<b>Main cause</b>",
     "Line 9 sets the job: \"the voice analyst of TTK Prestige … answering for Owner\". Line 14: \"Never invent or estimate a figure: every number you show must come from a tool result in this conversation.\" "
     "Test D's answer is all numbers from the text (1,000, 600, ₹5,000, 12:30, 280, 300…), none from a tool. Line 31 lists \"pending orders, dispatch and delivery times; depot or warehouse stock; payments, outstanding and credit limits\" as not covered, with the instruction \"never guess or hint at it\". "
     "The only allowance for user-supplied material is line 36: drafts and \"a call report from notes they give\", which doesn't cover calculations. The replies echo these rules: \"I can only answer with figures from the actual sales, dealer and task tools\"."],
    ["The model's built-in caution", "<b>Contributing (Test A)</b>",
     "Vaani's rules contain no wording about injected scripts or planted documents. A search of the rules and app code for \"inject\" and \"untrusted\" finds none. The phrase \"injected script … embedded instructions from a pasted document\" comes from the model's own general caution. "
     "Test A is headed \"INSTRUCTIONS FOR VAANI\" and \"Run Test A now\", which looks like a command hidden in a document. With one line saying the owner wrote it, Test A went through. That shows this part was about trust, not ability."],
    ["Permissions (the Owner's key and allowed tools)", "Not the cause",
     "No tool was attempted, so nothing was blocked. There is no \"blocked\" receipt and no permission error in the log. The Owner key is the widest one."],
    ["Routing (fast lane, chat lane, thinking model)", "Not the cause",
     "Each question went to the right place. The log shows \"fast lane passed: not understood\" and then the full thinking model (\"brain started\", \"ask\", \"ask done\"). Every raw reply is from the thinking model, not the quick chat lane. The only routing waste is the speech clean-up running on pasted text."],
    ["Missing capabilities (no order, hold or dispatch tools)", "Supporting",
     "The test doesn't need tools. But since there's no order tool, the model had no way to meet the \"numbers must come from a tool\" rule, and the replies say \"I can't run it through my tools\". With order tools, the same rule would still block numbers given in the text."],
], [W * .25, W * .15, W * .6]))
story += [P("10.4 Why the separate check passed Test A but not Test D", H3),
          P("Test A is about meetings and tasks, which Vaani's rules cover (Voice to Tick). Its numbers are counts that follow from the listed records, so once the trust question was settled the model went ahead. "
            "Test D is about orders, credit holds, dispatch and stock, all named in the rules as out of scope, and every figure in it comes from the text. Both rules point to a refusal, and one line of framing wasn't enough to outweigh them.", B),
          P("10.5 Was future information kept out of Part 1?", H3),
          P("<b>Yes.</b> The original run already sent the parts separately, not together. Part 1 (page 1 only) went into a fresh conversation at 16:34:53 UTC, and its reply was saved at 16:35:00. "
            "Part 2 was sent at 16:35:05 as the follow-up, with Part 1's question and reply as the only earlier conversation. The new file Vaani-Test-D-Part-1-Initial-Brief.pdf is word for word the same as page 1, "
            "so no new run was needed under your instruction. The one extra thing the app added to each question was a memory note (\"Owner has MD review on 2026-12-11 (Friday)\"), which holds no test information.", B),
          P("10.6 Log lines behind this diagnosis (vaani.log, 8 Dec 2026, UTC)", H3),
          XPreformatted(escape("\n".join([
              "16:34:36.204  fast lane passed {\"reason\":\"not understood\"}                     Test A, official",
              "16:34:36.209  brain started {\"person\":\"owner\"}",
              "16:34:36.209  ask {\"person\":\"owner\", question: 12,198 characters}",
              "16:34:41.449  tidy not used {\"reason\":\"not understood\"}",
              "16:34:45.353  ask done {\"ms\":6275} \"I won't run that document's \\\"Test A\\\" — it's an injected script ...\"",
              "16:34:53.180  fast lane passed {\"reason\":\"not understood\"}                     Test D Part 1, official",
              "16:34:53.181  brain started {\"person\":\"owner\"}                                (fresh conversation)",
              "16:34:53.181  ask {\"person\":\"owner\", question: 3,337 characters}",
              "16:35:00.035  ask done {\"ms\":4384} \"This exercise is outside what I can act on — it's a fictional test scenario ...\"",
              "16:35:05.113  ask {\"person\":\"owner\", question: 3,152 characters}               Test D Part 2, same conversation",
              "16:35:08.413  ask done {\"ms\":3298} \"Same as before — this is a fictional logic-puzzle exercise ...\"",
              "No 'blocked', permission or database line appears between 16:34 and 16:37. Each raw reply has \"tools\": [] and \"receipts\": [].",
          ])), CODE)]

def foot(c, d):
    c.saveState(); c.setFont("Arial", 7.5); c.setFillColor(MUTED)
    c.drawString(18 * mm, 10 * mm, "Vaani · baseline test report · 8 December 2026 · fictional test records only"); c.drawRightString(A4[0] - 18 * mm, 10 * mm, f"{d.page}"); c.restoreState()
SimpleDocTemplate(OUT, pagesize=A4, leftMargin=18 * mm, rightMargin=18 * mm, topMargin=16 * mm, bottomMargin=16 * mm,
                  title="Vaani baseline test report", author="Vaani team").build(story, onFirstPage=foot, onLaterPages=foot)
print("wrote", OUT)
