# What to ask the admin

We have read-only access to the Bi_Data database. That was enough to check the dashboard, build the keys and build Vaani on this Mac. To make Vaani complete and to share it with the team, we need the items below.

## A. Files and answers (needed now, for testing)

1. **The sales target Excel.** The Power BI dashboard reads targets from an Excel file on SharePoint that ai.admin@ttkprestige.com cannot see. Vaani now uses the database table SalesTargetsFY27, which is about 1% different (₹1,936 Cr against ₹1,914 Cr for April to November). Please share the Excel, or confirm which one is official.
1b. **Which channel is which number in the target table.** SalesTargetsFY27 lists channels as numbers 1 to 20 (for example channel 2 has ₹1,060 Cr and channel 10 has ₹535 Cr). The sales data uses names (ARD, PSK, E-Comm B2C, ...). Until someone maps one to the other, Vaani cannot give channel targets.
2. **The budget Excel.** Same as above. This unlocks "actual against budget".
3. **The Power BI file (.pbix) or its dataflows.** So every Vaani number follows exactly the same formulas as the dashboard.
4. **The full list of sales reps.** Rep code, name, branch and manager. Today only 323 of 696 rep codes have names.
5. **What the channel codes mean.** ARD, AD, OLFS RC, OLFS-NC, CPC, Rural, Others.
6. **Plant names.** For example, which city KND1, TND1 and HAW1 are.
7. **When the nightly data loads finish.** So Vaani refreshes its morning copy after them, not before.

## B. Things that are broken

8. **No current service tickets reach the database.** CRM_TICKET_DATA stopped in March 2024 and VCARE_TICKET_DETAILS in March 2024; CRM_SALES_DATA (service invoices) stops in December 2024. Yet ticket files (CRM_TICKET_DTL_yyyymmdd_hhmmss.csv) are logged in SERVICETKT_UPLOAD_LOG every night up to today. Where do those files go, and can they be loaded into a table (with ticket number, status, product, branch or city, created and closed dates, promised date and owner)? Then Vaani can answer "which complaints are open and who owns them".
9. **The monthly service scorecard stops at June 2026.** Is a newer month coming?

## C. Decisions for Finance (not IT)

10. **ZCR3 credit notes.** The dashboard leaves them out, which makes this year's revenue about ₹10.6 crore higher. Is that intended?
11. **Price used for domestic revenue.** The dashboard uses the price before discount for domestic sales (about ₹132 crore more than after discount). Is that intended?
12. **Customer-level figures.** May Finance and Sales see figures customer by customer? May anyone see customer phone numbers?

## D. To share Vaani with the team (later, after testing)

13. **A small server inside the company network** that can reach the database, to run Vaani's key server and morning copy.
14. **A read-only service account** for that server (not a person's login).
15. **Microsoft sign-in for Vaani** (an app registration in Microsoft Entra ID), so each person signs in with their work account and gets their own key.
16. **An Azure Speech key** for the Microsoft voices under the company's agreement (today Vaani uses Microsoft's free service, outside any agreement).
17. **A Claude account or API key for the company**, so Vaani's brain does not depend on one person's sign-in.
18. **Intune**, if the company uses it, to manage Vaani on phones.
19. **Permission to post in Teams**, for morning briefs and alerts.

## What we can promise IT

- Vaani only reads. It cannot change any data.
- Each person sees only their own area. The server enforces this, not the app.
- Every question is logged: who asked what, and what was blocked.
- No database password is stored in any app or on any phone.
