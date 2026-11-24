"""Rebuild every chart in 'Sales Dashboards.pdf' from data/cube.json and compare.
Run: uv run --with pandas python scripts/chart-compare.py
Each check prints dashboard value, value with the Power BI rules, and value from raw data with no rules."""
import json, pandas as pd

d = pd.DataFrame(json.load(open("data/cube.json")))
d["seg"] = d["seg"].replace("", None)

def period(name, py=False):
    y = 2025 if py else 2026
    nov = f"{y}-11"
    if name == "MTD":  m = (d.mon == nov) & (d.early == 1)
    if name == "QTD":  m = ((d.mon == f"{y}-10")) | ((d.mon == nov) & (d.early == 1))
    if name == "YTD":  m = (d.mon >= f"{y}-04") & (d.mon <= f"{y}-10") | ((d.mon == nov) & (d.early == 1))
    if name == "FULL": m = (d.mon >= f"{y-1}-04") & (d.mon <= f"{y}-03")  # full previous FY
    return d[m]

def agg(df, by, measure, rules=True):
    if rules:
        df = df[df.excl == "kept"]
        col = measure
    else:
        col = {"qty": "raw_qty", "qty_woc": "raw_qty", "rev": "raw_gross"}[measure]
    if by is None:
        return pd.Series({"Total": df[col].sum()})
    return df.groupby(by)[col].sum()

rows = []
def check(chart, period_label, df, by, measure, dash, scale=1):
    a = agg(df, by, measure, True); r = agg(df, by, measure, False)
    for k, v in dash.items():
        g = a.get(k, 0) / scale; w = r.get(k, 0) / scale
        rows.append(dict(chart=chart, period=period_label, item=k, dashboard=v, with_rules=round(g, 2), raw=round(w, 2)))

M, K = 1e6, 1e3
DOM = lambda df: df[df.org == "DOM"]
BR  = lambda df: df[df.region.isin(["South", "East", "North", "West"]) & ~df.branch.isin(["SO US", "SO Non-US"])]

# ---------- Revenue page (domestic only) ----------
for p, cards, seg, chs, cats in [
  ("MTD", {"Revenue": 690, "Revenue PY": 222},
          {"APPLIANCES": 362, "TRADITIONAL": 321, "SPARES": 7},
          {"AD": 32, "ARD": 239, "ASC": 4, "CSD": 78, "D2C": 1, "E-Comm B2B": 85, "E-Comm B2C": 21, "INSTITUTION": 21, "OLFS-NC": 25, "PSK": 121, "Q COM B2B": 27},
          {"PRESSURE COOKERS": 190, "COOKING": 187, "COOKWARE": 115, "SMALL DOMESTIC APPLIANCES": 104, "FOOD PREP": 65, "KITCHEN HARDWARE": 7, "ACCESSORIES": 6, "SPARES APPLIANCES": 4, "BOTTLES & FLASKS": 3, "SPARES TRADITIONAL": 3, "ELECTRIC PRESSURE COOKERS": 3, "NON-ELECTRICAL": 2}),
  ("YTD", {"Revenue": 22941, "Revenue PY": 17695},
          {"APPLIANCES": 11362, "TRADITIONAL": 11225, "SPARES": 354},
          {"AD": 1502, "ARD": 7478, "ASC": 138, "CSD": 1034, "E-Comm B2B": 3955, "E-Comm B2C": 460, "OLFS RC": 1318, "OLFS-NC": 1487, "Others": 88, "PSK": 3489, "Q COM B2B": 986},
          {"COOKWARE": 4063, "SMALL DOMESTIC APPLIANCES": 2452, "FOOD PREP": 2229, "KITCHEN HARDWARE": 294, "ACCESSORIES": 229, "SPARES TRADITIONAL": 207, "SPARES APPLIANCES": 147, "NON-ELECTRICAL": 107, "BOTTLES & FLASKS": 41, "ELECTRIC PRESSURE COOKERS": 37}),
]:
    cy, py = DOM(period(p)), DOM(period(p, True))
    check("Revenue card", p, cy, None, "rev", {"Total": cards["Revenue"]}, M)
    check("Revenue PY card", p, py, None, "rev", {"Total": cards["Revenue PY"]}, M)
    check("Segment revenue", p, cy, "seg", "rev", seg, M)
    check("Revenue by channel", p, cy, "ch", "rev", chs, M)
    check("Category revenue", p, cy, "cat", "rev", cats, M)
check("Channel revenue PY bars", "MTD", DOM(period("MTD", True)), "ch", "rev", {"ARD": 60, "PSK": 45, "E-Comm B2B": 2}, M)
check("Channel revenue PY bars", "YTD", DOM(period("YTD", True)), "ch", "rev", {"ARD": 5718, "E-Comm B2B": 2937, "PSK": 2813}, M)

# ---------- Quantity page (all sales orgs) ----------
for p, cards, seg, chs, cats in [
  ("MTD", {"Quantity": 627, "Quantity PY": 348}, {"TRADITIONAL": 336, "APPLIANCES": 210, "SPARES": 81},
          {"AD": 32, "ARD": 193, "ASC": 18, "CSD": 63, "D2C": 1, "E-Comm B2B": 48, "Exports": 18, "INSTITUTION": 21, "OLFS-NC": 39, "Others": 1, "PSK": 90, "Q COM B2B": 64},
          {"ACCESSORIES": 61, "BOTTLES & FLASKS": 6, "COOKING": 73, "COOKWARE": 141, "FOOD PREP": 26}),
  ("QTD", {"Quantity": 4198, "Quantity PY": 3741}, {"TRADITIONAL": 2104, "APPLIANCES": 1307, "SPARES": 786},
          {"AD": 250, "ARD": 1543, "ASC": 104, "CSD": 158, "E-Comm B2C": 72, "INSTITUTION": 176, "OLFS RC": 128, "OLFS-NC": 359, "Others": 2, "PSK": 490, "Q COM B2B": 371},
          {"BOTTLES & FLASKS": 25, "CLEANING AIDS": 1, "COOKWARE": 987, "ELECTRIC PRESSURE COOKERS": 2, "FOOD PREP": 168, "KITCHEN HARDWARE": 5}),
  ("YTD", {"Quantity": 23180, "Quantity PY": 21696}, {"TRADITIONAL": 12293, "APPLIANCES": 5684, "SPARES": 5203},
          {"AD": 1575, "ARD": 8149, "ASC": 670, "E-Comm B2B": 2797, "E-Comm B2C": 290, "INSTITUTION": 462, "OLFS RC": 781, "OLFS-NC": 2434, "Others": 100, "PSK": 2608, "Q COM B2B": 1718},
          {"ACCESSORIES": 2667, "BOTTLES & FLASKS": 98, "CLEANING AIDS": 7, "COOKING": 2662, "COOKWARE": 5342, "ELECTRIC PRESSURE COOKERS": 7, "ELECTRICAL": 2, "FOOD PREP": 866, "KITCHEN HARDWARE": 26, "MICROWAVE COOKERS": 5}),
]:
    cy, py = period(p), period(p, True)
    check("Quantity card", p, cy, None, "qty", {"Total": cards["Quantity"]}, K)
    check("Quantity PY card", p, py, None, "qty", {"Total": cards["Quantity PY"]}, K)
    check("Segment quantity", p, cy, "seg", "qty", seg, K)
    check("Quantity by channel", p, cy, "ch", "qty", chs, K)
    check("Category quantity", p, cy, "cat", "qty", cats, K)
check("Channel quantity PY bars", "MTD", period("MTD", True), "ch", "qty", {"ARD": 100, "PSK": 40, "Q COM B2B": 51}, K)
check("Channel quantity PY bars", "QTD", period("QTD", True), "ch", "qty", {"ARD": 1346, "PSK": 434, "Q COM B2B": 258}, K)
check("Channel quantity PY bars", "YTD", period("YTD", True), "ch", "qty", {"ARD": 7490, "E-Comm B2B": 2223, "PSK": 2361}, K)

# ---------- Branch tables (FY2027 to date vs full FY2026) ----------
br_rev_cy = {"South": 11009888825, "Bangalore": 3693587136, "Hyderabad": 1668918434, "Ernakulam": 1382644002, "Trichy": 1355363145, "Chennai": 1099623557, "Vijayawada": 957660666, "Hubli": 678875273, "Goa": 173216612,
  "East": 2211540268, "Calcutta": 1172048064, "Guwahati": 356980989, "Cuttack": 321618575, "Patna": 245308080, "Jharkhand": 115584560,
  "North": 4371734781, "Haryana": 2149957914, "Delhi": 626879234, "Gaziabad": 398958536, "Ludhiana": 389186837, "Lucknow": 344168371, "Jaipur": 291876964, "Jammu & Kashmir": 121963179, "Uttaranchal": 48605844, "Himachal Pradesh": 137903,
  "West": 2903134897, "Mumbai": 1073579497, "Pune": 902125562, "Ahmedabad": 508408651, "Indore": 273144572, "Raipur": 145876615}
br_rev_py = {"South": 14134669225, "Bangalore": 4855380794, "Hyderabad": 2072280322, "Ernakulam": 1630419210, "Trichy": 1757508309, "Chennai": 1549803609, "Vijayawada": 1236983894, "Hubli": 808321345, "Goa": 223971742,
  "East": 2909561781, "Calcutta": 1522673585, "Guwahati": 502960398, "Cuttack": 414984522, "Patna": 309448178, "Jharkhand": 159495098,
  "North": 5146474240, "Haryana": 2507639977, "Delhi": 713096448, "Gaziabad": 444778689, "Ludhiana": 480514939, "Lucknow": 448832440, "Jaipur": 318213257, "Jammu & Kashmir": 170238267, "Uttaranchal": 63160223,
  "West": 3910413604, "Mumbai": 1616423672, "Pune": 1110153954, "Ahmedabad": 628111754, "Indore": 362711538, "Raipur": 193012685}
br_qty_cy = {"South": 11300797, "Bangalore": 3587664, "Hyderabad": 1732981, "Ernakulam": 1598765, "Trichy": 1486499, "Chennai": 1236077, "Vijayawada": 890183, "Hubli": 593084, "Goa": 175544,
  "East": 2174943, "Calcutta": 1149793, "Guwahati": 356740, "Cuttack": 299116, "Patna": 254447, "Jharkhand": 114847,
  "North": 4050298, "Haryana": 1864446, "Delhi": 578880, "Gaziabad": 456085, "Ludhiana": 378720, "Lucknow": 356444, "Jaipur": 284145, "Jammu & Kashmir": 74305, "Uttaranchal": 57187, "Himachal Pradesh": 86,
  "West": 3425026, "Mumbai": 1303195, "Pune": 995394, "Ahmedabad": 644673, "Indore": 322495, "Raipur": 159269}
br_qty_py = {"South": 17434990, "Bangalore": 5254107, "Hyderabad": 2693572, "Ernakulam": 2309840, "Trichy": 2375661, "Chennai": 2270896, "Vijayawada": 1460363, "Hubli": 815982, "Goa": 254571,
  "East": 3131412, "Calcutta": 1661893, "Guwahati": 550957, "Cuttack": 428792, "Patna": 320685, "Jharkhand": 169085,
  "North": 5430457, "Haryana": 2550007, "Delhi": 783201, "Gaziabad": 558284, "Ludhiana": 524401, "Lucknow": 498314, "Jaipur": 316308, "Jammu & Kashmir": 117864, "Uttaranchal": 82078,
  "West": 5308064, "Mumbai": 2251904, "Pune": 1337263, "Ahmedabad": 946505, "Indore": 523680, "Raipur": 248712}

def by_branch_and_region(df, measure, rules):
    return pd.concat([agg(df, "branch", measure, rules), agg(df, "region", measure, rules)])
def check_br(chart, df, measure, dash):
    a = by_branch_and_region(df, measure, True); r = by_branch_and_region(df, measure, False)
    for k, v in dash.items():
        rows.append(dict(chart=chart, period="FY27 to date" if "CY" in chart else "FY26 full", item=k, dashboard=v, with_rules=round(a.get(k, 0)), raw=round(r.get(k, 0))))
check_br("Branch revenue CY", BR(period("YTD")), "rev", br_rev_cy)
check_br("Branch revenue PY", BR(period("FULL")), "rev", br_rev_py)
check_br("Branch quantity CY", BR(period("YTD")), "qty", br_qty_cy)
check_br("Branch quantity PY", BR(period("FULL")), "qty", br_qty_py)

# ---------- Channel tables ----------
ch_rev = {"AD": (1502164814, 1979344708), "ARD": (7477984588, 9601485253), "ASC": (137552920, 168866745), "Cash & Carry": (177482520, 246778306), "CPC": (256492898, 347603905), "CSD": (1033884019, 1335236395), "D2C": (73520733, 92238439), "E-Comm B2B": (3954504046, 4455449434), "E-Comm B2C": (459975646, 753809733), "Exports": (355198375, 682246062), "IKEA - Dom sales": (28739159, 60564740), "INSTITUTION": (438364490, 465855708), "Oil Companies": (9747091, 38007961), "OLFS RC": (1317657163, 1493911730), "OLFS-NC": (1486764991, 2133101961), "Others": (88098270, 217012446), "Total": (23296376800, 29528164776)}
ch_qty = {"AD": (1575056, 2364251), "ARD": (8148863, 13160496), "ASC": (670479, 987056), "Cash & Carry": (164105, 231305), "CPC": (226456, 360365), "CSD": (694137, 931497), "D2C": (33532, 46405), "E-Comm B2B": (2797043, 3509777), "E-Comm B2C": (289904, 499951), "Exports": (371664, 2504515), "IKEA - Dom sales": (43576, 187556), "INSTITUTION": (462304, 489598), "Oil Companies": (43388, 401943), "OLFS RC": (780988, 997136), "OLFS-NC": (2434402, 3600768), "Others": (99625, 415751), "Total": (23179855, 36310487)}
for chart, dash, measure in [("Channel revenue", ch_rev, "rev"), ("Channel quantity", ch_qty, "qty")]:
    for lab, df, idx in [("CY", period("YTD"), 0), ("PY", period("FULL"), 1)]:
        a = agg(df, "ch", measure, True); r = agg(df, "ch", measure, False)
        a["Total"] = a.sum(); r["Total"] = r.sum()
        for k, v in dash.items():
            rows.append(dict(chart=f"{chart} {lab}", period="FY27 to date" if lab == "CY" else "FY26 full", item=k, dashboard=v[idx], with_rules=round(a.get(k, 0)), raw=round(r.get(k, 0))))

# ---------- Product tables ----------
prod_rev = {"TRADITIONAL": (11555086365, 15011977382), "PRESSURE COOKERS": (6860986096, 9118982954), "COOKWARE": (4222946434, 5196945748), "ACCESSORIES": (229087100, 307871255), "NON-ELECTRICAL": (106940482, 165765340), "BOTTLES & FLASKS": (40994159, 70342578), "ELECTRIC PRESSURE COOKERS": (36983584, 36575375), "OTHER TRADITIONAL": (31788674, 61566539), "CLEANING AIDS": (20994284, 32515689), "MICROWAVE COOKERS": (4365553, 21411904),
  "APPLIANCES": (11382019962, 13942312904), "COOKING": (6378586161, 7172314350), "SMALL DOMESTIC APPLIANCES": (2452713702, 3063531186), "FOOD PREP": (2248533752, 3254683325), "KITCHEN HARDWARE": (294429961, 410835220), "ELECTRICAL": (7954265, 38236673), "PURIFIERS": (-201002, 2286874),
  "SPARES": (359270521, 573874490), "SPARES TRADITIONAL": (212042430, 386487039), "SPARES APPLIANCES": (146998491, 187217899), "JUDGE SPARES APPLIANCES": (158256, 54158), "JUDGE SPARES TRADITIONAL": (70906, 54618)}
prod_qty = {"TRADITIONAL": (12292719, 19281473), "COOKWARE": (5341748, 8767788), "PRESSURE COOKERS": (3975835, 5673893), "ACCESSORIES": (2666736, 4175578), "NON-ELECTRICAL": (153026, 376985), "BOTTLES & FLASKS": (97836, 157439), "OTHER TRADITIONAL": (38476, 82391), "MICROWAVE COOKERS": (5396, 28038), "CLEANING AIDS": (6961, 13338), "ELECTRIC PRESSURE COOKERS": (6705, 6023),
  "APPLIANCES": (5684179, 7889935), "COOKING": (2662486, 3204338), "SMALL DOMESTIC APPLIANCES": (2128223, 3230897), "FOOD PREP": (865515, 1400309), "KITCHEN HARDWARE": (25662, 37333), "ELECTRICAL": (2309, 11787), "PURIFIERS": (-39, 1465),
  "SPARES": (5202957, 9139079), "SPARES TRADITIONAL": (4540734, 8181435), "SPARES APPLIANCES": (660061, 956243), "JUDGE SPARES TRADITIONAL": (1534, 1131), "JUDGE SPARES APPLIANCES": (626, 162)}
SEGS = {"TRADITIONAL", "APPLIANCES", "SPARES"}
for chart, dash, measure in [("Product revenue", prod_rev, "rev"), ("Product quantity", prod_qty, "qty")]:
    for lab, df, idx in [("CY", period("YTD"), 0), ("PY", period("FULL"), 1)]:
        for k, v in dash.items():
            if k in SEGS:
                a = agg(df, "seg", measure, True).get(k, 0); r = agg(df, "seg", measure, False).get(k, 0)
            else:
                # category inside its segment (ACCESSORIES and ELECTRICAL appear in more than one segment)
                seg = "TRADITIONAL" if list(dash).index(k) < list(dash).index("APPLIANCES") else ("APPLIANCES" if list(dash).index(k) < list(dash).index("SPARES") else "SPARES")
                sub = df[df.seg == seg]
                a = agg(sub, "cat", measure, True).get(k, 0); r = agg(sub, "cat", measure, False).get(k, 0)
            rows.append(dict(chart=f"{chart} {lab}", period="FY27 to date" if lab == "CY" else "FY26 full", item=k, dashboard=v[idx], with_rules=round(a), raw=round(r)))

out = pd.DataFrame(rows)
def verdict(r):
    tol = max(abs(r.dashboard) * 0.005, 1.0 if abs(r.dashboard) < 1000 else 0)  # 0.5%, or rounding of K/M labels
    if abs(r.with_rules - r.dashboard) <= max(tol, 0.5 if r.dashboard < 1e5 else tol): return "match"
    return "differs"
out["result"] = out.apply(verdict, axis=1)
out["diff_pct"] = ((out.with_rules - out.dashboard) / out.dashboard.abs().where(out.dashboard != 0) * 100).round(2)
out["raw_vs_dash_pct"] = ((out.raw - out.dashboard) / out.dashboard.abs().where(out.dashboard != 0) * 100).round(1)
out.to_csv("data/chart-compare.csv", index=False)
pd.set_option("display.width", 250); pd.set_option("display.max_rows", 500)
print(out.groupby("chart", sort=False).result.value_counts().unstack(fill_value=0))
print(out[out.result == "differs"].to_string())
