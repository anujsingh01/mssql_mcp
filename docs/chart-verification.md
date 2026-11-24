# Chart-by-chart verification of "Sales Dashboards.pdf" against raw SQL data

Run on 2026-11-23. Dashboard refreshed 2026-11-09, latest invoice 2026-11-08.
Scripts: `scripts/chart-extract.js` (pulls data/cube.json), `scripts/chart-compare.py` (writes data/chart-compare.csv), `scripts/top10-check.js`.

## Answer
The dashboard numbers are built correctly from the raw data. The raw data does NOT equal the dashboard:
the dashboard applies hidden rules that remove about two thirds of the raw quantity and 45% of raw domestic revenue.
With those rules applied, 377 of 417 values match. All 40 that differ are explained by product and customer
master records edited after the refresh, except a 0.085% revenue residual.

## Coverage
18 screenshots, 7 pages: Revenue (MTD/QTD/YTD), Quantity (MTD/QTD/YTD), Branch tables (revenue and quantity),
Channel tables (revenue and quantity), Product tables (3 segments x revenue and quantity).
Not checkable: Target values (Excel source, not in SQL); Revenue QTD (the PDF repeats the MTD screenshot).

## Raw vs dashboard, year to date
| Step | Quantity (all orgs) | Revenue (domestic) |
|---|---:|---:|
| Raw data, every line | 73,450,146 | 41,410.6M |
| Remove plant-to-plant stock transfers (ZGST) | -51,632,743 | -18,667.4M |
| Remove credit notes (ZCR3) | +330,890 | +106.3M |
| Zero free, sample and claim lines | -719,715 | n/a |
| Multiply by conversion factor | +1,751,276 | n/a |
| Use BasicPrice for domestic, add quantity discount | n/a | +111.1M |
| Result | 23,179,854 | 22,960.6M |
| Dashboard | 23,180K | 22,941M |

## Results by chart
| Chart | Values checked | Match | Notes |
|---|---:|---:|---|
| Revenue and Quantity cards, CY and PY | 10 | 10 | |
| Channel PY bars | 15 | 15 | |
| Branch tables, CY and PY | 122 | 122 | every branch exact |
| Channel tables, CY and PY | 68 | 64 | 4 = one customer moved Institution to Others |
| Segment bars | 15 | 7 | 8 = 5 hose/trolley products moved Traditional to Appliances on 16-Nov |
| Category bars | 43 | 37 | same reclassification |
| Channel donuts | 56 | 52 | customer move; ARD MTD 0.6% |
| Product tables | 88 | 70 | same reclassification |
| Top-10 tables | 10 totals | 6 exact, 4 within 0.1% | |

Proof of the explanations:
- Customer whose master record changed after 09-Nov moved into "Others": 35,764 units, 24.49M. Dashboard gap: Others -35,763 units / -24.49M, Institution +35,764 / +24.49M.
- Products 74080, 62694, 70681, 50901, 43135 (LPG hoses, hood kit, cylinder trolley) changed 16-11-2026, now APPLIANCES/OTHERS: 415,919 units CY. Dashboard gap: Appliances -415,591, Traditional/Accessories +416,115. Last year: 579,614 vs gap 579,751.

## Problems in the dashboard itself (data is right, presentation is wrong)
1. Table pages compare this year to date against the FULL previous year (verified: every branch PY equals FY2026 Apr-Mar). Growth shows -22% revenue, -36% quantity. The cards compare like for like and show +29.65% and +6.84%.
2. Channel quantity table shows a "Target Revenue" column in rupees, while its achievement % uses a quantity target (AD: 1,575,056 / 53.55% = 2.94M units, column shows 2,222,632,406).
3. Product table targets repeat identical values across unrelated categories (309,009; 170,770,119; 717,488; 717,440). Electric pressure cookers target 3,216,889,093 against 37M sales; microwave cookers achievement 1412%. Target-to-category mapping is broken.
4. Top-10 customer tables split one company into two rows by spelling (Flipkart, Avenue Supermarts, Airplaza), so the largest customers look smaller.
