// Service questions: the monthly service quality scorecard (CRM_SQI_DATA_MONTHLY_BASIS).
// The daily ticket table stopped updating in March 2024, so live tickets are not offered.
import { z } from "zod";
import { audited } from "./audit.js";
import { cachedQuery, round } from "./golden.js";

const LEVEL = { branch: "BRANCH WISE", asm: "ASM WISE", rsm: "RSM WISE", service_centre: "ASC WISE" };
const n = (c) => `TRY_CAST(${c} AS float)`;

export function registerService(server, key) {
  server.registerTool("service_scorecard", {
    title: "Service scorecard",
    description: "Monthly service quality scorecard: final score, grade and national rank, with turnaround (TAT), customer happiness (NPS), escalations, cancellations and tickets pending over 15 days. By branch, area manager (asm), regional manager (rsm) or service centre. Latest month unless a month is given.",
    inputSchema: {
      level: z.enum(Object.keys(LEVEL)).default("branch"),
      year: z.number().int().optional(), month: z.number().int().min(1).max(12).optional(),
      name: z.string().optional().describe("Part of a branch, manager or service centre name to filter, e.g. CHENNAI"),
      sort: z.enum(["best", "worst"]).default("worst"),
      top: z.number().int().min(3).max(40).default(15),
    },
  }, audited(key, "service_scorecard", async ({ level, year, month, name, sort, top }) => {
    const params = { lv: LEVEL[level] };
    if (!year || !month) {
      const l = await cachedQuery(`SELECT TOP 1 TRY_CAST([YEAR] AS int) AS y, TRY_CAST([MONTH] AS int) AS m FROM dbo.CRM_SQI_DATA_MONTHLY_BASIS
        WHERE REPORT_TYPE = @lv ORDER BY TRY_CAST([YEAR] AS int) DESC, TRY_CAST([MONTH] AS int) DESC`, { params });
      year = l.rows[0]?.y; month = l.rows[0]?.m;
    }
    Object.assign(params, { y: String(year), m: String(month) });
    let where = "REPORT_TYPE = @lv AND [YEAR] = @y AND [MONTH] = @m";
    if (name) { params.nm = `%${name}%`; where += " AND (BRANCH LIKE @nm OR ASM LIKE @nm OR RSM LIKE @nm OR ASC_NAME LIKE @nm OR ZONE LIKE @nm)"; }
    const r = await cachedQuery(`SELECT TOP (${top}) ZONE, RSM, BRANCH, ASM, ASC_NAME, ASC_CITY, ${n("FINAL_SCORE")} AS score, GRADE, ${n("NATIONAL_RANK")} AS national_rank,
        ${n("TAT_ACHIEVEMENT")} AS tat, ${n("NPS_ACHIEVEMENT")} AS nps, ${n("ESCALATION_ACHIEVEMENT")} AS escalation, ${n("CANCELLATION_ACHIEVEMENT")} AS cancellation,
        ${n("PENDING_15DAYS_ACHIEVEMENT")} AS pending_15d, ${n("HAPPY_CODE_ACHIEVEMENT")} AS happy_code
      FROM dbo.CRM_SQI_DATA_MONTHLY_BASIS WHERE ${where} ORDER BY ${n("FINAL_SCORE")} ${sort === "best" ? "DESC" : "ASC"}`, { params });
    const label = (x) => level === "branch" ? x.BRANCH : level === "asm" ? `${x.ASM} (${x.BRANCH})` : level === "rsm" ? `${x.RSM} (${x.ZONE})` : `${x.ASC_NAME}, ${x.ASC_CITY}`;
    const monthsOld = (() => { const now = new Date(); return (now.getUTCFullYear() - year) * 12 + (now.getUTCMonth() + 1 - month); })();
    return {
      answer: r.rows.map((x) => ({ name: label(x), zone: x.ZONE, final_score: round(x.score, 1), grade: x.GRADE, national_rank: round(x.national_rank),
        tat_within_target_pct: round(x.tat, 1), nps: round(x.nps, 1), escalation_pct: round(x.escalation, 2), cancellation_pct: round(x.cancellation, 2), pending_over_15_days_pct: round(x.pending_15d, 2) })),
      receipt: {
        tool: "service_scorecard", key: key.label, data_as_of: `${year}-${String(month).padStart(2, "0")} (monthly scorecard, ${monthsOld} months old)`,
        rules_version: "service scorecard v1 (CRM_SQI monthly table, as published; not independently checked)",
        warning: "The daily service ticket table has not updated since March 2024, although files still arrive nightly. Live ticket counts are not available until IT fixes that load.",
        your_key_hid: "Customer names and phone numbers",
      },
    };
  }));
}
