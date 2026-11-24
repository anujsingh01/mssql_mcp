# Department and owner access design (proposal, 2026-11-23)

The handover PDF defines no departments and no access rules. All 53 KPIs in it are sales KPIs.
This is a proposal based on what the database can actually separate.

## Core idea: one server, many keys
Not one MCP server per department. One server, one set of certified KPI definitions, and a "key" per person.
The key says which rows (region, branch, channel, segment, customers) and which tools that person gets.
The server adds those filters to every query itself. The AI model never sees rows outside the key,
so a clever question cannot leak another team's numbers.
Reason: ten servers means ten copies of the same revenue formula drifting apart. That is how the dashboard got its four display errors.

Requirement: the server must know who is asking. That needs company sign-in (Microsoft 365) when hosted for the team. Today the database login `inwiz` sees everything, so all scoping must live in our server.

## Roles and what each key opens
| Role | Rows they see | Tools and data |
|---|---|---|
| Owner / MD | everything | all KPIs, free-form questions, cross-department views, audit log, data-quality alerts |
| National sales head | all sales | all 53 sales KPIs, targets, budget, rankings |
| Region head (South, East, North, West) | own region's branches | sales KPIs; peer rank among regions without peers' figures |
| Branch manager (31 branches) | own branch | sales KPIs, own top customers and products, rank among branches |
| Channel head (E-Comm, ARD, Institution, CSD, Exports, PSK ...) | own channel, all regions | sales KPIs plus channel feeds (e-commerce, DMS sub-dealer, PSK store sales) |
| Category / brand manager (Traditional, Appliances, Spares; Prestige, Judge) | own segment or division | sales by product, returns, service tickets per product, new launches |
| Finance | all, totals only | revenue, discounts, credit notes, returns, budget variance; no customer contact data |
| Supply chain | stock and movement | SAP stock, procurement, plant-to-plant transfers (the data sales removes) |
| Service | tickets | CRM and VCare tickets, linked to product |
| Field sales rep | own customers (sales group) | own customers' sales, journey plans, what each customer stopped buying |

## Creative ideas
1. A "receipt" on every answer: which rules were applied, data freshness, and rows hidden by the key. People trust a number they can trace.
2. Certified tools for everyone, free-form SQL only for the owner and the data team. Each KPI is a named tool with one definition, so the same question gets the same answer for everyone.
3. "Why did it move?" tool: breaks any change into branch, channel, product and customer drivers in one reply.
4. Rank without exposure: a branch manager sees "you are 4th of 31 on growth" but never the other branches' figures.
5. Morning brief per role: each person gets their own five numbers and one thing to act on, every working day.
6. Watchdog for the owner: daily checks like the ones in this project (master data changed after refresh, products with junk conversion factors, unknown invoice types). Problems reach the owner before they reach a dashboard.
7. Like-for-like enforced: the server refuses to compare part of this year with all of last year. That fixes the dashboard's biggest display error by design.
8. Cross-department views for the owner only: "this product sells well, but its service tickets doubled", or "this branch hits target, but stock transfers into it tripled".
9. Lost-customer radar for reps: customers who bought every month last year and nothing for 60 days.
10. Audit log: who asked what, visible to the owner.

## Build order
1. Fix and certify the sales KPIs (done for the main ones; targets need the SharePoint Excel file).
2. Owner key plus one pilot: one region head and one branch manager.
3. Add channel and category keys.
4. Bring in finance, supply chain and service. Their data exists in the database but has not been checked yet.
5. Host for the team with IT, behind company sign-in.

## Open points the business must decide
- Who maps people to keys (HR list, or IT group membership).
- Whether finance may see customer-level data.
- The person-to-branch and person-to-sales-group list: the database has sales group codes (e.g. 078, 108) but no names.
